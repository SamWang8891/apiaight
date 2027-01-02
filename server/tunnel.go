package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/crypto/ssh"
)

// dialFunc opens a connection as net.Dialer.DialContext does; the proxy's transport dials with one.
type dialFunc func(ctx context.Context, network, addr string) (net.Conn, error)

// tunnelError is a failure to reach an address through the tunnel. Cause is one of the run-time
// causes in the spec's Messages; none holds a password, a passphrase or key material.
type tunnelError struct {
	Target, Cause string
	// Refusal: one side refused the other (its sign-in, its host key, or every algorithm it offers),
	// so trying again at once would end the same way.
	Refusal bool
}

func (e *tunnelError) Error() string { return "through SSH to " + e.Target + ": " + e.Cause }

// tunnel reaches addresses from the SSH server's side: each DialContext opens a direct-tcpip channel,
// so the SSH server makes the TCP connection (and resolves a name) itself. Every dial shares one SSH
// connection, opened when first needed, replaced when lost, and dropped when the SSH server falls
// silent.
type tunnel struct {
	cfg    *SSHConfig
	logger *slog.Logger

	// Tests may change these before the first connection. dialTimeout limits both the TCP connect to
	// the SSH server and the SSH server's connect to a target.
	// refusalHold is how long the tunnel waits after a refusal before it connects again.
	keepaliveInterval, keepaliveTimeout, dialTimeout, handshakeTimeout, refusalHold time.Duration

	ctx    context.Context // ends at Close, which ends a connection being opened
	cancel context.CancelFunc
	wg     sync.WaitGroup // the tunnel's goroutines: an opening, and two per connection

	mu           sync.Mutex
	conn         *tunnelConn // the open connection, or nil
	opening      *opening    // the connection being opened, or nil
	refused      error       // the last refusal, the answer to every caller until refusedUntil
	refusedUntil time.Time
	closed       bool
}

// tunnelConn is one SSH connection.
type tunnelConn struct {
	client  *ssh.Client
	link    *heardConn    // the TCP connection beneath
	hostKey ssh.PublicKey // the one the SSH server presented
	ask     chan struct{} // asks for a keepalive now, not at the next interval (askNow); holds one
	ended   chan struct{} // closed once the connection has ended
	reason  string        // why the tunnel dropped it; guarded by tunnel.mu
}

// askNow asks the SSH server for a sign of life; one request at a time is enough.
func (c *tunnelConn) askNow() {
	select {
	case c.ask <- struct{}{}:
	default:
	}
}

// targetConn is a connection to a target, through c.
type targetConn struct {
	net.Conn
	t *tunnel
	c *tunnelConn
}

// Write asks for a keepalive as well, so that a request on a connection kept from an earlier one finds
// a silent SSH server about as soon as a request that opens one.
func (x *targetConn) Write(b []byte) (int, error) {
	x.c.askNow()
	n, err := x.Conn.Write(b)
	return n, x.name(err)
}

func (x *targetConn) Read(b []byte) (int, error) {
	n, err := x.Conn.Read(b)
	return n, x.name(err)
}

// name blames the SSH connection for err when that is what broke. The channel itself says io.EOF, as
// when the target hangs up.
func (x *targetConn) name(err error) error {
	if err == nil {
		return nil
	}
	if reason := x.t.lost(x.c); reason != "" {
		return x.t.fail("the SSH connection was lost: " + reason)
	}
	return err
}

// heardConn notes when anything last arrived, and the error that ended it.
type heardConn struct {
	net.Conn
	last atomic.Pointer[time.Time]
	end  atomic.Pointer[error]
}

func (c *heardConn) Read(b []byte) (int, error) {
	n, err := c.Conn.Read(b)
	if n > 0 {
		now := time.Now()
		c.last.Store(&now)
	}
	if err != nil {
		end := err
		c.end.Store(&end)
	}
	return n, err
}

func (c *heardConn) heardSince(t time.Time) bool {
	last := c.last.Load()
	return last != nil && last.After(t)
}

// opening is one attempt to open the connection. Callers that need the connection meanwhile wait
// for it and share its outcome.
type opening struct {
	done chan struct{}
	conn *tunnelConn
	err  error
}

func newTunnel(cfg *SSHConfig, logger *slog.Logger) *tunnel {
	ctx, cancel := context.WithCancel(context.Background())
	return &tunnel{
		cfg:               cfg,
		logger:            logger,
		keepaliveInterval: 30 * time.Second,
		keepaliveTimeout:  15 * time.Second,
		dialTimeout:       10 * time.Second,
		handshakeTimeout:  15 * time.Second,
		refusalHold:       30 * time.Second,
		ctx:               ctx,
		cancel:            cancel,
	}
}

// DialContext connects to addr from the SSH server's side. The SSH server gets dialTimeout to
// connect, as a direct dial does. A connection that turns out to be dead, or on which nothing at all
// arrives meanwhile, is dropped and the dial tried once more on a new one. The network is always TCP.
func (t *tunnel) DialContext(ctx context.Context, _, addr string) (net.Conn, error) {
	for retried := false; ; retried = true {
		c, err := t.connection(ctx)
		if err != nil {
			return nil, err
		}
		start := time.Now()
		c.askNow() // so that a live SSH server is heard, even if addr never answers it
		open, cancel := context.WithTimeout(ctx, t.dialTimeout)
		conn, err := c.client.DialContext(open, "tcp", addr)
		cancel()
		if err == nil {
			return &targetConn{Conn: conn, t: t, c: c}, nil
		}
		var refused *ssh.OpenChannelError
		switch {
		case errors.As(err, &refused):
			return nil, t.refusal(refused, addr)
		case ctx.Err() != nil:
			return nil, t.fail(ctx.Err().Error()) // the caller gave up; the connection is not to blame
		case errors.Is(err, context.DeadlineExceeded):
			if c.link.heardSince(start) {
				// The SSH server is still connecting; the connection is not to blame either.
				return nil, t.fail(fmt.Sprintf("the SSH server did not connect to %s within %d s", addr, int(t.dialTimeout/time.Second)))
			}
			err = errors.New("the SSH server stopped answering")
		}
		t.drop(c, err.Error())
		if retried {
			return nil, t.fail("the SSH connection was lost: " + err.Error())
		}
	}
}

// Connect opens the connection unless one is open, and returns the host key the SSH server presented.
func (t *tunnel) Connect(ctx context.Context) (presented ssh.PublicKey, err error) {
	c, err := t.connection(ctx)
	if err != nil {
		return nil, err
	}
	return c.hostKey, nil
}

// Close closes the connection, ends one being opened, and waits for the tunnel's goroutines. Later
// dials fail with "the tunnel is closed".
func (t *tunnel) Close() error {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return nil
	}
	t.closed = true
	c := t.conn
	t.conn = nil
	t.mu.Unlock()
	t.cancel()
	if c != nil {
		c.client.Close()
	}
	t.wg.Wait()
	return nil
}

func (t *tunnel) fail(cause string) error {
	return &tunnelError{Target: t.cfg.Target(), Cause: cause}
}

func (t *tunnel) refuse(cause string) error {
	return &tunnelError{Target: t.cfg.Target(), Cause: cause, Refusal: true}
}

// connection returns the open connection, or opens one. Callers that arrive while it is being
// opened wait for that attempt and share its outcome. A refusal is then the answer to every caller
// for refusalHold: each page of the app sends several requests, and sshd (PerSourcePenalties) and
// fail2ban block an address after a few refused sign-ins, which would also hide the reason. Any other
// failed attempt is not kept, so the next caller tries again. The attempt does not end with a
// caller's ctx, only the caller's wait does.
func (t *tunnel) connection(ctx context.Context) (*tunnelConn, error) {
	t.mu.Lock()
	switch {
	case t.closed:
		t.mu.Unlock()
		return nil, t.fail("the tunnel is closed")
	case t.conn != nil:
		c := t.conn
		t.mu.Unlock()
		return c, nil
	case time.Now().Before(t.refusedUntil):
		err := t.refused
		t.mu.Unlock()
		return nil, err
	}
	o := t.opening
	if o == nil {
		o = &opening{done: make(chan struct{})}
		t.opening = o
		t.wg.Add(1)
		go t.open(o)
	}
	t.mu.Unlock()
	select {
	case <-o.done:
		return o.conn, o.err
	case <-ctx.Done():
		return nil, t.fail(ctx.Err().Error())
	}
}

func (t *tunnel) open(o *opening) {
	defer t.wg.Done()
	c, err := t.dial()
	var refused *tunnelError
	t.mu.Lock()
	t.opening = nil
	switch {
	case t.closed:
		if c != nil {
			c.client.Close()
		}
		c, err = nil, t.fail("the tunnel is closed")
	case c != nil:
		t.conn = c
		t.wg.Add(2)
		go t.watch(c)
		go t.keepalive(c)
	case errors.As(err, &refused) && refused.Refusal:
		// Said, so that nobody restarts apiaight for a correction made on the SSH server.
		refused.Cause += fmt.Sprintf("; apiaight waits %d s before it tries again", int(t.refusalHold/time.Second))
		t.refused, t.refusedUntil = refused, time.Now().Add(t.refusalHold)
	}
	t.mu.Unlock()
	o.conn, o.err = c, err
	close(o.done)
}

// dial opens and signs in to a new SSH connection.
func (t *tunnel) dial() (*tunnelConn, error) {
	raw, err := (&net.Dialer{Timeout: t.dialTimeout}).DialContext(t.ctx, "tcp", t.cfg.Addr)
	if err != nil {
		return nil, t.fail("cannot connect to the SSH server: " + err.Error())
	}
	// The callback runs again at each later key exchange; only the first key is kept here.
	presented := make(chan ssh.PublicKey, 1)
	var in signIn
	config := &ssh.ClientConfig{
		User:              t.cfg.User,
		Auth:              t.authMethods(&in),
		HostKeyAlgorithms: hostKeyAlgorithms(t.cfg.HostKeys),
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			select {
			case presented <- key:
			default:
			}
			return t.checkHostKey(key)
		},
		AuthCallback: func(c *ssh.ClientAuthContext) (ssh.AuthMethod, error) {
			in.accepted, in.taken, in.failed = c.AllowedMethods, c.PartialSuccessMethods, c.TriedMethods
			return nil, nil // go on with the next of Auth that the SSH server accepts
		},
	}
	stop := context.AfterFunc(t.ctx, func() { raw.Close() })
	defer stop()
	deadline := time.Now().Add(t.handshakeTimeout)
	raw.SetDeadline(deadline)
	link := &heardConn{Conn: raw}
	conn, chans, reqs, err := ssh.NewClientConn(link, t.cfg.Addr, config)
	if err != nil {
		var refused *tunnelError                           // from checkHostKey
		var nothingInCommon *ssh.AlgorithmNegotiationError // such as no host key of an accepted type
		failed := "the SSH handshake failed: " + strings.TrimPrefix(err.Error(), "ssh: handshake failed: ")
		switch {
		case errors.As(err, &refused):
			return nil, refused
		case in.refused(err):
			return nil, t.refuse(fmt.Sprintf("SSH sign-in as %s failed (%s)", t.cfg.User, in.outcome(t.cfg.Methods(), err)))
		case errors.As(err, &nothingInCommon):
			return nil, t.refuse(failed)
		case errors.Is(err, os.ErrDeadlineExceeded) || !time.Now().Before(deadline):
			return nil, t.fail(fmt.Sprintf("the SSH server did not finish the handshake within %d s", int(t.handshakeTimeout/time.Second)))
		}
		return nil, t.fail(failed)
	}
	raw.SetDeadline(time.Time{})
	c := &tunnelConn{client: ssh.NewClient(conn, chans, reqs), link: link, ask: make(chan struct{}, 1), ended: make(chan struct{})}
	select {
	case c.hostKey = <-presented:
	default:
	}
	return c, nil
}

// authMethods are the configured ways to sign in, in the order of SSHConfig.Methods: the key, then
// the password, which also answers keyboard-interactive prompts. Each notes its use in in.
func (t *tunnel) authMethods(in *signIn) []ssh.AuthMethod {
	var methods []ssh.AuthMethod
	if t.cfg.Signer != nil {
		methods = append(methods, ssh.PublicKeysCallback(func() ([]ssh.Signer, error) {
			in.try(byKey)
			return []ssh.Signer{t.cfg.Signer}, nil
		}))
	}
	if password := t.cfg.Password; password != "" {
		answer := func(_, _ string, questions []string, _ []bool) ([]string, error) {
			answers := make([]string, len(questions))
			for i := range answers {
				in.try(byPassword)
				answers[i] = password
			}
			return answers, nil
		}
		methods = append(methods, ssh.PasswordCallback(func() (string, error) {
			in.try(byPassword)
			return password, nil
		}), ssh.KeyboardInteractive(answer))
	}
	return methods
}

// signIn is what is known of one attempt to sign in.
type signIn struct {
	tried    []string // the ways used, as SSHConfig.Methods names them
	accepted []string // the SSH methods the server last said it accepts; none before it said so
	taken    []string // the SSH methods it took, when it asks for another besides
	failed   []string // the SSH methods it did not take
}

func (in *signIn) try(way string) {
	if !slices.Contains(in.tried, way) {
		in.tried = append(in.tried, way)
	}
}

// refused reports whether err, which ended the handshake, is the SSH server's no: it had said how to
// sign in, and the connection did not break off. The error's text is no guide: x/crypto returns the
// last method's own, such as "unexpected message type 51" from an OpenSSH without PAM, which fails
// keyboard-interactive without asking anything.
func (in *signIn) refused(err error) bool {
	var broken net.Error
	return len(in.accepted) > 0 && !errors.As(err, &broken) && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF)
}

// outcome says which of the configured ways a refused sign-in used and, where that is not the whole
// story, what the SSH server wants.
func (in *signIn) outcome(configured []string, err error) string {
	var parts []string
	if len(in.tried) > 0 {
		parts = append(parts, "tried: "+strings.Join(in.tried, ", "))
	}
	_, said, brokeOff := strings.Cut(err.Error(), "ssh: disconnect, reason ")
	accepted := strings.Join(in.accepted, ", ")
	switch {
	case brokeOff:
		_, said, _ = strings.Cut(said, ": ") // after the reason's number
		parts = append(parts, "the SSH server broke off: "+said)
	case len(in.taken) > 0:
		// Unless it asks for the key or password it just refused, which is among the tried. What it asks for
		// by keyboard-interactive may be something other than the password it got there.
		if !slices.ContainsFunc(in.accepted, func(method string) bool {
			return method != "keyboard-interactive" && slices.Contains(in.failed, method) && !slices.Contains(in.taken, method)
		}) {
			parts = append(parts, "the SSH server also asks for: "+accepted)
		}
	case len(in.tried) < len(configured):
		parts = append(parts, "the SSH server accepts only: "+accepted)
	}
	return strings.Join(parts, "; ")
}

// hostKeyAlgorithms are the algorithms of the accepted keys, so that a server with several host keys
// presents an accepted one. An RSA key signs with SHA-2, or with SHA-1 for a server that knows no
// better.
func hostKeyAlgorithms(keys []ssh.PublicKey) []string {
	var algorithms []string
	for _, key := range keys {
		names := []string{key.Type()}
		if key.Type() == ssh.KeyAlgoRSA {
			names = []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256, ssh.KeyAlgoRSA}
		}
		for _, name := range names {
			if !slices.Contains(algorithms, name) {
				algorithms = append(algorithms, name)
			}
		}
	}
	return algorithms
}

// checkHostKey refuses a revoked key, then any key not among the accepted ones.
func (t *tunnel) checkHostKey(key ssh.PublicKey) error {
	same := func(k ssh.PublicKey) bool { return bytes.Equal(k.Marshal(), key.Marshal()) }
	switch {
	case slices.ContainsFunc(t.cfg.Revoked, same):
		return t.refuse(fmt.Sprintf("the SSH server's host key (%s) is marked @revoked in %s", ssh.FingerprintSHA256(key), t.cfg.HostKeySource))
	case slices.ContainsFunc(t.cfg.HostKeys, same):
		return nil
	}
	return t.refuse(fmt.Sprintf("the SSH server's host key (%s) does not match %s: the key changed, or someone is intercepting the connection", ssh.FingerprintSHA256(key), t.cfg.HostKeySource))
}

// refusal explains why the SSH server would not open a channel to addr.
func (t *tunnel) refusal(e *ssh.OpenChannelError, addr string) error {
	switch e.Reason {
	case ssh.Prohibited:
		return t.fail(fmt.Sprintf("the SSH server refused to forward to %s (check AllowTcpForwarding and PermitOpen for %s in sshd_config, or permitopen in its authorized_keys)", addr, t.cfg.User))
	case ssh.ConnectionFailed:
		cause := fmt.Sprintf("nothing answers at %s on the SSH server's side", addr)
		if e.Message != "" { // tells a refused port from a name that does not resolve, or a time-out
			cause += ": " + e.Message
		}
		return t.fail(cause)
	}
	message := e.Message
	if message == "" {
		message = e.Reason.String()
	}
	return t.fail(fmt.Sprintf("the SSH server could not open a connection to %s: %s", addr, message))
}

// drop closes c and, if it is the open connection, makes room for a new one.
func (t *tunnel) drop(c *tunnelConn, reason string) {
	t.mu.Lock()
	if c.reason == "" {
		c.reason = reason
	}
	if t.conn == c {
		t.conn = nil
	}
	t.mu.Unlock()
	c.client.Close()
}

// lost is why c ended: why the tunnel dropped it, or how the connection broke. "" while it is open.
func (t *tunnel) lost(c *tunnelConn) string {
	t.mu.Lock()
	defer t.mu.Unlock()
	if c.reason != "" {
		return c.reason
	}
	if end := c.link.end.Load(); end != nil {
		return (*end).Error()
	}
	return ""
}

// watch waits for c to end, whichever side ends it, makes room for a new connection, and logs the
// loss unless the tunnel was closed.
func (t *tunnel) watch(c *tunnelConn) {
	defer t.wg.Done()
	err := c.client.Wait()
	close(c.ended)
	t.mu.Lock()
	if t.conn == c {
		t.conn = nil
	}
	reason, closed := c.reason, t.closed
	t.mu.Unlock()
	if closed {
		return
	}
	if reason == "" && err != nil {
		reason = err.Error() // the SSH server or the network ended it
	}
	t.logger.Warn("ssh tunnel connection lost; a new one is opened when the app needs it", "ssh", t.cfg.Target(), "error", reason)
}

// keepalive asks the SSH server for a reply every keepaliveInterval, and with each dial and write. It
// drops c when nothing at all arrives for keepaliveTimeout while the reply is due, so that a
// connection the network lost without a word is replaced instead of holding requests until TCP gives
// up. Any reply counts: OpenSSH fails requests it does not know. So does anything else, as for
// OpenSSH's own ServerAliveInterval: on a slow link the reply waits behind a large answer.
func (t *tunnel) keepalive(c *tunnelConn) {
	defer t.wg.Done()
	tick := time.NewTicker(t.keepaliveInterval)
	defer tick.Stop()
	for {
		select {
		case <-c.ended:
			return
		case <-tick.C:
		case <-c.ask:
		}
		replied := make(chan struct{})
		go func() {
			defer close(replied)
			c.client.SendRequest("keepalive@openssh.com", true, nil) // an error means c has ended
		}()
		for waiting := true; waiting; {
			since := time.Now()
			select {
			case <-replied:
				waiting = false
			case <-time.After(t.keepaliveTimeout):
				if c.link.heardSince(since) {
					continue
				}
				t.drop(c, fmt.Sprintf("the SSH server did not answer a keepalive within %d s", int(t.keepaliveTimeout/time.Second)))
				<-replied // closing c ends the request
				return
			}
		}
	}
}
