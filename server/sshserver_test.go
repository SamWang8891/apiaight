package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"io"
	"net"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// testRejectMessage is what the test SSH server says when it refuses a channel with
// testSSHOptions.Reject.
const testRejectMessage = "the test server refuses this channel"

// testSSHOptions sets up startTestSSHServer.
type testSSHOptions struct {
	// Password and AuthorizedKey are the sign-ins it accepts; it offers the methods of those set.
	Password      string
	AuthorizedKey ssh.PublicKey
	// NoPAM also offers keyboard-interactive, and fails it without a question, as an OpenSSH built
	// without PAM does (Alpine's, and so dev/sshd).
	NoPAM bool
	// SecondFactor asks for keyboard-interactive after the key, and accepts no answer.
	SecondFactor bool
	// MaxAuthTries is sshd's setting: after so many refused tries it breaks off. 0 means 6.
	MaxAuthTries int
	// DropOnPassword closes the connection when a password arrives, as a server that goes down then.
	DropOnPassword bool
	// HostKeys are its host keys; empty means one new ed25519 key.
	HostKeys []ssh.Signer
	// Reject, when not zero, refuses every direct-tcpip channel with that reason.
	Reject ssh.RejectionReason
	// SilentFirst makes the first connection that signs in answer nothing from then on, neither a
	// global request nor a channel, as when the server's machine lost power or the network forgot the
	// connection. Otherwise, and on every later connection, each global request that wants a reply
	// gets a failure reply, as OpenSSH answers keepalive@openssh.com.
	SilentFirst bool
	// DropAfterHandshake closes each connection right after its handshake.
	DropAfterHandshake bool
	// Hold, a host:port, leaves each direct-tcpip request for it unanswered until its connection
	// ends, as sshd connecting to a target that drops every packet.
	Hold string
}

// testSSHServer is an SSH server on 127.0.0.1 that serves direct-tcpip channels (local forwarding)
// by dialing the target itself, as sshd does.
type testSSHServer struct {
	Addr string

	opts     testSSHOptions
	config   *ssh.ServerConfig
	listener net.Listener
	wg       sync.WaitGroup // every goroutine but the accept loop

	mu          sync.Mutex
	accepted    int                   // TCP connections, signed in or not
	open        map[net.Conn]struct{} // connections not yet ended
	connections int                   // connections that signed in
	first       string                // the session ID of the first connection that signed in
	requested   []string              // each direct-tcpip target, as host:port
	tried       []string              // each sign-in method a client tried, "none" left out
}

// startTestSSHServer starts the server; it stops at the end of the test, closing every connection.
func startTestSSHServer(t *testing.T, o testSSHOptions) *testSSHServer {
	t.Helper()
	if len(o.HostKeys) == 0 {
		o.HostKeys = []ssh.Signer{newSigner(t)}
	}
	s := &testSSHServer{opts: o, open: map[net.Conn]struct{}{}}
	s.config = &ssh.ServerConfig{
		MaxAuthTries: o.MaxAuthTries,
		// x/crypto calls this before it tells the client the outcome, so a connection is counted
		// before the client's sign-in (and so its Connect or dial) returns.
		AuthLogCallback: func(meta ssh.ConnMetadata, method string, err error) {
			if method == "none" {
				return
			}
			s.mu.Lock()
			defer s.mu.Unlock()
			s.tried = append(s.tried, method)
			if err == nil {
				s.connections++
				if s.connections == 1 {
					s.first = string(meta.SessionID())
				}
			}
		},
	}
	if o.Password != "" {
		s.config.PasswordCallback = func(_ ssh.ConnMetadata, password []byte) (*ssh.Permissions, error) {
			if o.DropOnPassword {
				s.DropAll()
			}
			if string(password) != o.Password {
				return nil, errors.New("wrong password")
			}
			return nil, nil
		}
	}
	if o.AuthorizedKey != nil {
		s.config.PublicKeyCallback = func(_ ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if !bytes.Equal(key.Marshal(), o.AuthorizedKey.Marshal()) {
				return nil, errors.New("not the authorized key")
			}
			if o.SecondFactor {
				return nil, &ssh.PartialSuccessError{Next: ssh.ServerAuthCallbacks{KeyboardInteractiveCallback: refuseAnyAnswer}}
			}
			return nil, nil
		}
	}
	if o.NoPAM {
		s.config.KeyboardInteractiveCallback = func(ssh.ConnMetadata, ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
			return nil, errors.New("nothing to ask with")
		}
	}
	for _, key := range o.HostKeys {
		s.config.AddHostKey(key)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s.listener, s.Addr = l, l.Addr().String()
	accepting := make(chan struct{})
	go s.accept(accepting)
	t.Cleanup(func() {
		l.Close()
		<-accepting // no connection is added after this
		s.DropAll()
		s.wg.Wait()
	})
	return s
}

// refuseAnyAnswer asks for a one-time code and accepts none.
func refuseAnyAnswer(_ ssh.ConnMetadata, ask ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
	if _, err := ask("", "", []string{"Code: "}, []bool{false}); err != nil {
		return nil, err
	}
	return nil, errors.New("wrong code")
}

func (s *testSSHServer) accept(done chan<- struct{}) {
	defer close(done)
	for {
		raw, err := s.listener.Accept()
		if err != nil {
			return
		}
		s.mu.Lock()
		s.accepted++
		s.open[raw] = struct{}{}
		s.mu.Unlock()
		s.wg.Add(1)
		go s.serve(raw)
	}
}

func (s *testSSHServer) serve(raw net.Conn) {
	defer s.wg.Done()
	defer func() {
		raw.Close()
		s.mu.Lock()
		delete(s.open, raw)
		s.mu.Unlock()
	}()
	conn, chans, reqs, err := ssh.NewServerConn(raw, s.config)
	if err != nil {
		return
	}
	if s.opts.DropAfterHandshake {
		conn.Close()
		return
	}
	s.mu.Lock()
	silent := s.opts.SilentFirst && string(conn.SessionID()) == s.first
	s.mu.Unlock()
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		for req := range reqs {
			if req.WantReply && !silent {
				req.Reply(false, nil)
			}
		}
	}()
	for ch := range chans {
		if silent {
			continue
		}
		s.wg.Add(1)
		go s.channel(conn, ch)
	}
}

// channel serves one channel the client opened on conn.
func (s *testSSHServer) channel(conn *ssh.ServerConn, nc ssh.NewChannel) {
	defer s.wg.Done()
	if nc.ChannelType() != "direct-tcpip" {
		nc.Reject(ssh.UnknownChannelType, "only direct-tcpip")
		return
	}
	// RFC 4254, 7.2: the host and port to connect to, then the originator's.
	var target struct {
		Host       string
		Port       uint32
		OriginHost string
		OriginPort uint32
	}
	if err := ssh.Unmarshal(nc.ExtraData(), &target); err != nil {
		nc.Reject(ssh.ConnectionFailed, "malformed direct-tcpip request")
		return
	}
	addr := net.JoinHostPort(target.Host, strconv.Itoa(int(target.Port)))
	s.mu.Lock()
	s.requested = append(s.requested, addr)
	s.mu.Unlock()
	if s.opts.Reject != 0 {
		nc.Reject(s.opts.Reject, testRejectMessage)
		return
	}
	if addr == s.opts.Hold {
		conn.Wait()
		return
	}
	up, err := net.DialTimeout("tcp", addr, 5*time.Second)
	if err != nil {
		nc.Reject(ssh.ConnectionFailed, err.Error())
		return
	}
	ch, reqs, err := nc.Accept()
	if err != nil {
		up.Close()
		return
	}
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		ssh.DiscardRequests(reqs)
	}()
	// Copy both ways; when either way ends, close both, which ends the other.
	copied := make(chan struct{}, 2)
	go func() {
		io.Copy(up, ch)
		copied <- struct{}{}
	}()
	go func() {
		io.Copy(ch, up)
		copied <- struct{}{}
	}()
	<-copied
	ch.Close()
	up.Close()
	<-copied
}

// HostKey is the public half of the server's first host key.
func (s *testSSHServer) HostKey() ssh.PublicKey { return s.opts.HostKeys[0].PublicKey() }

// Accepted counts the TCP connections, each counted before its client heard anything.
func (s *testSSHServer) Accepted() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.accepted
}

// Connections counts the connections that signed in, each counted before its client heard so.
func (s *testSSHServer) Connections() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.connections
}

// Requested lists each direct-tcpip target the clients asked for, as host:port.
func (s *testSSHServer) Requested() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.requested)
}

// Tried lists each sign-in method the clients tried, in order, without "none".
func (s *testSSHServer) Tried() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.tried)
}

// DropAll closes every connection, as a restart of the SSH server would.
func (s *testSSHServer) DropAll() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for raw := range s.open {
		raw.Close()
	}
}

func newSigner(t *testing.T) ssh.Signer {
	t.Helper()
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return signer
}
