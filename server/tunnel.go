package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

// dialFunc opens a connection as net.Dialer.DialContext does; the proxy's transport dials with one.
type dialFunc func(ctx context.Context, network, addr string) (net.Conn, error)

// tunnelError is a failure to reach an address through the tunnel. Cause is one of the run-time
// causes in the spec's Messages; none holds a password, a passphrase or key material.
type tunnelError struct {
	Target, Cause string
}

func (e *tunnelError) Error() string { return "through SSH to " + e.Target + ": " + e.Cause }

// tunnel reaches addresses from the SSH server's side: each DialContext opens a direct-tcpip channel,
// so the SSH server makes the TCP connection (and resolves a name) itself. Every dial shares one SSH
// connection, opened when first needed, replaced when lost, and dropped when the SSH server stops
// answering keepalives.
type tunnel struct {
	cfg    *SSHConfig
	logger *slog.Logger

	// Tests may change these before the first connection. dialTimeout limits both the TCP connect to
	// the SSH server and the SSH server's connect to a target.
	keepaliveInterval, keepaliveTimeout, dialTimeout, handshakeTimeout time.Duration

	ctx    context.Context // ends at Close, which ends a connection being opened
	cancel context.CancelFunc
	wg     sync.WaitGroup // the tunnel's goroutines: an opening, and two per connection

	mu      sync.Mutex
	conn    *tunnelConn // the open connection, or nil
	opening *opening    // the connection being opened, or nil
	closed  bool
}

// tunnelConn is one SSH connection.
type tunnelConn struct {
	client  *ssh.Client
	hostKey ssh.PublicKey // the one the SSH server presented
	ended   chan struct{} // closed once the connection has ended
	reason  string        // why the tunnel dropped it; guarded by tunnel.mu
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
		ctx:               ctx,
		cancel:            cancel,
	}
}

// DialContext connects to addr from the SSH server's side. The SSH server gets dialTimeout to
// connect, as a direct dial does. A connection that turns out to be dead is dropped and the dial
// tried once more on a new one. The network is always TCP.
func (t *tunnel) DialContext(ctx context.Context, _, addr string) (net.Conn, error) {
	for retried := false; ; retried = true {
		c, err := t.connection(ctx)
		if err != nil {
			return nil, err
		}
		open, cancel := context.WithTimeout(ctx, t.dialTimeout)
		conn, err := c.client.DialContext(open, "tcp", addr)
		cancel()
		if err == nil {
			return conn, nil
		}
		var refused *ssh.OpenChannelError
		switch {
		case errors.As(err, &refused):
			return nil, t.refusal(refused, addr)
		case ctx.Err() != nil:
			return nil, t.fail(ctx.Err().Error()) // the caller gave up; the connection is not to blame
		case errors.Is(err, context.DeadlineExceeded):
			// The SSH server is still connecting; the connection is not to blame either.
			return nil, t.fail(fmt.Sprintf("the SSH server did not connect to %s within %d s", addr, int(t.dialTimeout/time.Second)))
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

// connection returns the open connection, or opens one. Callers that arrive while it is being
// opened wait for that attempt and share its outcome; a failed attempt is not kept, so the next
// caller tries again. The attempt does not end with a caller's ctx, only the caller's wait does.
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
	config := &ssh.ClientConfig{
		User:              t.cfg.User,
		Auth:              t.authMethods(),
		HostKeyAlgorithms: hostKeyAlgorithms(t.cfg.HostKeys),
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			select {
			case presented <- key:
			default:
			}
			return t.checkHostKey(key)
		},
	}
	stop := context.AfterFunc(t.ctx, func() { raw.Close() })
	defer stop()
	deadline := time.Now().Add(t.handshakeTimeout)
	raw.SetDeadline(deadline)
	conn, chans, reqs, err := ssh.NewClientConn(raw, t.cfg.Addr, config)
	if err != nil {
		var refused *tunnelError // from checkHostKey
		switch {
		case errors.As(err, &refused):
			return nil, refused
		case strings.Contains(err.Error(), "unable to authenticate"):
			return nil, t.fail(fmt.Sprintf("SSH sign-in as %s failed (tried: %s)", t.cfg.User, strings.Join(t.cfg.Methods(), ", ")))
		case errors.Is(err, os.ErrDeadlineExceeded) || !time.Now().Before(deadline):
			return nil, t.fail(fmt.Sprintf("the SSH server did not finish the handshake within %d s", int(t.handshakeTimeout/time.Second)))
		}
		return nil, t.fail("the SSH handshake failed: " + strings.TrimPrefix(err.Error(), "ssh: handshake failed: "))
	}
	raw.SetDeadline(time.Time{})
	c := &tunnelConn{client: ssh.NewClient(conn, chans, reqs), ended: make(chan struct{})}
	select {
	case c.hostKey = <-presented:
	default:
	}
	return c, nil
}

// authMethods are the configured ways to sign in, in the order of SSHConfig.Methods: the key, then
// the password, which also answers keyboard-interactive prompts.
func (t *tunnel) authMethods() []ssh.AuthMethod {
	var methods []ssh.AuthMethod
	if t.cfg.Signer != nil {
		methods = append(methods, ssh.PublicKeys(t.cfg.Signer))
	}
	if password := t.cfg.Password; password != "" {
		answer := func(_, _ string, questions []string, _ []bool) ([]string, error) {
			answers := make([]string, len(questions))
			for i := range answers {
				answers[i] = password
			}
			return answers, nil
		}
		methods = append(methods, ssh.Password(password), ssh.KeyboardInteractive(answer))
	}
	return methods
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
		return t.fail(fmt.Sprintf("the SSH server's host key (%s) is marked @revoked in %s", ssh.FingerprintSHA256(key), t.cfg.HostKeySource))
	case slices.ContainsFunc(t.cfg.HostKeys, same):
		return nil
	}
	return t.fail(fmt.Sprintf("the SSH server's host key (%s) does not match %s: the key changed, or someone is intercepting the connection", ssh.FingerprintSHA256(key), t.cfg.HostKeySource))
}

// refusal explains why the SSH server would not open a channel to addr.
func (t *tunnel) refusal(e *ssh.OpenChannelError, addr string) error {
	switch e.Reason {
	case ssh.Prohibited:
		return t.fail(fmt.Sprintf("the SSH server refused to forward to %s (check AllowTcpForwarding and PermitOpen for %s in sshd_config, or permitopen in its authorized_keys)", addr, t.cfg.User))
	case ssh.ConnectionFailed:
		return t.fail(fmt.Sprintf("nothing answers at %s on the SSH server's side", addr))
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

// keepalive asks the SSH server for a reply every keepaliveInterval and drops c when none comes
// within keepaliveTimeout, so that a connection the network lost without a word is replaced instead
// of holding requests until TCP gives up. Any reply counts: OpenSSH fails requests it does not know.
func (t *tunnel) keepalive(c *tunnelConn) {
	defer t.wg.Done()
	tick := time.NewTicker(t.keepaliveInterval)
	defer tick.Stop()
	for {
		select {
		case <-c.ended:
			return
		case <-tick.C:
		}
		replied := make(chan struct{})
		go func() {
			defer close(replied)
			c.client.SendRequest("keepalive@openssh.com", true, nil) // an error means c has ended
		}()
		timeout := time.NewTimer(t.keepaliveTimeout)
		select {
		case <-replied:
			timeout.Stop()
		case <-timeout.C:
			t.drop(c, fmt.Sprintf("the SSH server did not answer a keepalive within %d s", int(t.keepaliveTimeout/time.Second)))
			<-replied // closing c ends the request
			return
		}
	}
}
