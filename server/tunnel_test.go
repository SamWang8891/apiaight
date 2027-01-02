package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// adminRoutes is what newUpstream, the fake Admin API, answers to GET /apisix/admin/routes.
const adminRoutes = `{"total":0,"list":[]}`

// tunnelConfig signs in to s as deploy with the password pw and accepts s's host key.
func tunnelConfig(s *testSSHServer) *SSHConfig {
	return &SSHConfig{Addr: s.Addr, User: "deploy", Password: "pw",
		HostKeys: []ssh.PublicKey{s.HostKey()}, HostKeySource: "SSH_HOST_KEY"}
}

// syncBuffer holds log output that the tunnel's goroutines write while a test reads it.
type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

// openTunnel is newTunnel with its logs kept; it is closed at the end of the test.
func openTunnel(t *testing.T, cfg *SSHConfig) (*tunnel, *syncBuffer) {
	t.Helper()
	logs := &syncBuffer{}
	tun := newTunnel(cfg, slog.New(slog.NewTextHandler(logs, nil)))
	t.Cleanup(func() { tun.Close() })
	return tun, logs
}

// fetch GETs url through the tunnel on a connection of its own.
func fetch(tun *tunnel, url string) (status int, body string, err error) {
	transport := &http.Transport{DialContext: tun.DialContext, DisableKeepAlives: true}
	defer transport.CloseIdleConnections()
	res, err := (&http.Client{Transport: transport, Timeout: 10 * time.Second}).Get(url)
	if err != nil {
		return 0, "", err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	return res.StatusCode, string(b), err
}

// mustFetch fetches the fake Admin API's routes and wants them.
func mustFetch(t *testing.T, tun *tunnel, up *upstream) {
	t.Helper()
	status, body, err := fetch(tun, up.URL+"/apisix/admin/routes")
	if err != nil || status != http.StatusOK || body != adminRoutes {
		t.Fatalf("fetch = %d %q, %v; want 200 %q", status, body, err, adminRoutes)
	}
}

// dial opens a connection to addr through the tunnel, giving up after 10 s.
func dial(t *testing.T, tun *tunnel, addr string) (net.Conn, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, err := tun.DialContext(ctx, "tcp", addr)
	if conn != nil {
		t.Cleanup(func() { conn.Close() })
	}
	return conn, err
}

// tunnelErr is the *tunnelError in err; the test fails when there is none.
func tunnelErr(t *testing.T, err error) *tunnelError {
	t.Helper()
	var te *tunnelError
	if !errors.As(err, &te) {
		t.Fatalf("error %v (%T) is not a *tunnelError", err, err)
	}
	return te
}

func assertTunnelError(t *testing.T, err error, want string) {
	t.Helper()
	if got := tunnelErr(t, err).Error(); got != want {
		t.Errorf("error\n got %q\nwant %q", got, want)
	}
}

// waits is how the tunnel ends the report of a refusal.
const waits = "; apiaight waits 30 s before it tries again"

func assertTunnelErrorPrefix(t *testing.T, err error, prefix string) {
	t.Helper()
	if got := tunnelErr(t, err).Error(); !strings.HasPrefix(got, prefix) {
		t.Errorf("error\n got %q\nwant it to start with %q", got, prefix)
	}
}

// waitFor polls cond until it holds; the test fails after 10 s.
func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); !cond(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
	}
}

// closedAddr is an address on 127.0.0.1 that nothing listens on.
func closedAddr(t *testing.T) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	l.Close()
	return addr
}

// startRawServer listens on 127.0.0.1 and hands each connection to serve. At the end of the test
// it closes the listener and every connection, and waits for serve to return.
func startRawServer(t *testing.T, serve func(net.Conn)) string {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var (
		wg    sync.WaitGroup
		mu    sync.Mutex
		conns []net.Conn
	)
	accepting := make(chan struct{})
	go func() {
		defer close(accepting)
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			mu.Lock()
			conns = append(conns, c)
			mu.Unlock()
			wg.Add(1)
			go func() {
				defer wg.Done()
				serve(c)
			}()
		}
	}()
	t.Cleanup(func() {
		l.Close()
		<-accepting
		mu.Lock()
		for _, c := range conns {
			c.Close()
		}
		mu.Unlock()
		wg.Wait()
	})
	return l.Addr().String()
}

func TestTunnelTimingsAreTheSpecs(t *testing.T) {
	tun, _ := openTunnel(t, &SSHConfig{Addr: "ssh.example.com:22", User: "deploy", Password: "pw"})
	got := []time.Duration{tun.keepaliveInterval, tun.keepaliveTimeout, tun.dialTimeout, tun.handshakeTimeout, tun.refusalHold}
	want := []time.Duration{30 * time.Second, 15 * time.Second, 10 * time.Second, 15 * time.Second, 30 * time.Second}
	if !slices.Equal(got, want) {
		t.Errorf("keepalive interval, keepalive timeout, dial timeout, handshake timeout, refusal hold = %v, want %v", got, want)
	}
}

func TestTunnelSignsInWithAPassword(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, _ := openTunnel(t, tunnelConfig(s))
	mustFetch(t, tun, up)
}

func TestTunnelSignsInWithAKey(t *testing.T) {
	up := newUpstream(t)
	key := newSigner(t)
	s := startTestSSHServer(t, testSSHOptions{AuthorizedKey: key.PublicKey()})
	cfg := tunnelConfig(s)
	cfg.Password, cfg.Signer = "", key
	tun, _ := openTunnel(t, cfg)
	mustFetch(t, tun, up)
}

func TestTunnelTriesTheKeyThenThePassword(t *testing.T) {
	up := newUpstream(t)
	// The server takes keys, but not this one; the password it takes.
	s := startTestSSHServer(t, testSSHOptions{Password: "pw", AuthorizedKey: newSigner(t).PublicKey()})
	cfg := tunnelConfig(s)
	cfg.Signer = newSigner(t)
	tun, _ := openTunnel(t, cfg)
	mustFetch(t, tun, up)
	if got, want := s.Tried(), []string{"publickey", "password"}; !slices.Equal(got, want) {
		t.Errorf("methods tried = %q, want %q", got, want)
	}
}

func TestTunnelRefusesAnotherHostKey(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	cfg := tunnelConfig(s)
	cfg.HostKeys = []ssh.PublicKey{newSigner(t).PublicKey()}
	tun, _ := openTunnel(t, cfg)
	_, _, err := fetch(tun, up.URL+"/apisix/admin/routes")
	assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": the SSH server's host key ("+
		ssh.FingerprintSHA256(s.HostKey())+") does not match SSH_HOST_KEY: the key changed, or someone is intercepting the connection"+waits)
	if n := up.count(); n != 0 {
		t.Errorf("the Admin API saw %d requests, want none", n)
	}
	if n := s.Connections(); n != 0 {
		t.Errorf("%d connections signed in, want none", n)
	}
}

func TestTunnelRefusesARevokedHostKey(t *testing.T) {
	for _, listed := range []bool{false, true} {
		up := newUpstream(t)
		s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
		cfg := tunnelConfig(s)
		cfg.HostKeys = []ssh.PublicKey{newSigner(t).PublicKey()}
		if listed {
			// Revoked wins over listed.
			cfg.HostKeys = append(cfg.HostKeys, s.HostKey())
		}
		cfg.Revoked = []ssh.PublicKey{s.HostKey()}
		cfg.HostKeySource = "SSH_HOST_KEY_FILE"
		tun, _ := openTunnel(t, cfg)
		_, _, err := fetch(tun, up.URL+"/apisix/admin/routes")
		assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": the SSH server's host key ("+
			ssh.FingerprintSHA256(s.HostKey())+") is marked @revoked in SSH_HOST_KEY_FILE"+waits)
		if n := up.count(); n != 0 {
			t.Errorf("listed %v: the Admin API saw %d requests, want none", listed, n)
		}
	}
}

func TestTunnelReportsAFailedSignIn(t *testing.T) {
	mine, other := newSigner(t), newSigner(t).PublicKey()
	for name, tc := range map[string]struct {
		server   testSSHOptions
		key      ssh.Signer
		password string
		want     string
	}{
		"a wrong password": {testSSHOptions{Password: "the-right-password"}, nil, "a-wrong-password",
			"(tried: password)"},
		// x/crypto then returns keyboard-interactive's own error, "unexpected message type 51".
		"a wrong password, at an OpenSSH without PAM": {testSSHOptions{Password: "the-right-password", NoPAM: true}, nil, "a-wrong-password",
			"(tried: password)"},
		"a wrong key and a wrong password": {testSSHOptions{Password: "the-right-password", AuthorizedKey: other}, mine, "a-wrong-password",
			"(tried: public key, password)"},
		"a password, where only keys are taken": {testSSHOptions{AuthorizedKey: other}, nil, "a-wrong-password",
			"(the SSH server accepts only: publickey)"},
		"a wrong key and a password, where only keys are taken": {testSSHOptions{AuthorizedKey: other}, mine, "a-wrong-password",
			"(tried: public key; the SSH server accepts only: publickey)"},
		"the right key, where a second factor is asked for": {testSSHOptions{AuthorizedKey: mine.PublicKey(), SecondStep: []string{"keyboard-interactive"}}, mine, "",
			"(tried: public key; the SSH server also asks for: keyboard-interactive)"},
		"the right key, and a password that is not the second factor": {testSSHOptions{AuthorizedKey: mine.PublicKey(), SecondStep: []string{"keyboard-interactive"}}, mine, "a-wrong-password",
			"(tried: public key, password; the SSH server also asks for: keyboard-interactive)"},
		"the right key, where a password is asked for too": {testSSHOptions{AuthorizedKey: mine.PublicKey(), SecondStep: []string{"password"}}, mine, "",
			"(tried: public key; the SSH server also asks for: password)"},
		"the right key, where a second key is asked for": {testSSHOptions{AuthorizedKey: mine.PublicKey(), SecondStep: []string{"publickey"}}, mine, "",
			"(tried: public key; the SSH server also asks for: publickey)"},
		// What was tried and refused is not still asked for.
		"the right key and a wrong password, where both are asked for": {testSSHOptions{AuthorizedKey: mine.PublicKey(), SecondStep: []string{"password"}}, mine, "a-wrong-password",
			"(tried: public key, password)"},
		"the right key and a wrong password, where the password is taken either way": {testSSHOptions{AuthorizedKey: mine.PublicKey(), SecondStep: []string{"password", "keyboard-interactive"}}, mine, "a-wrong-password",
			"(tried: public key, password)"},
		"the right password and a wrong key, where both are asked for": {testSSHOptions{Password: "the-right-password", SecondStep: []string{"publickey"}}, mine, "the-right-password",
			"(tried: password, public key)"},
		"a server that breaks off at the first refusal": {testSSHOptions{Password: "the-right-password", NoPAM: true, MaxAuthTries: 1}, nil, "a-wrong-password",
			`(tried: password; the SSH server broke off: "too many authentication failures")`},
	} {
		t.Run(name, func(t *testing.T) {
			s := startTestSSHServer(t, tc.server)
			cfg := tunnelConfig(s)
			cfg.Signer, cfg.Password = tc.key, tc.password
			tun, logs := openTunnel(t, cfg)
			_, err := dial(t, tun, "127.0.0.1:9180")
			assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": SSH sign-in as deploy failed "+tc.want+waits)
			for _, text := range []string{err.Error(), logs.String()} {
				if strings.Contains(text, "a-wrong-password") {
					t.Errorf("%q repeats the password", text)
				}
			}
		})
	}
}

// A connection that breaks off while signing in says nothing about the credentials, and the next
// request tries again at once.
func TestTunnelDoesNotTakeALostConnectionForAFailedSignIn(t *testing.T) {
	s := startTestSSHServer(t, testSSHOptions{Password: "pw", NoPAM: true, DropOnPassword: true})
	tun, _ := openTunnel(t, tunnelConfig(s))
	for range 2 {
		_, err := dial(t, tun, "127.0.0.1:9180")
		assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+s.Addr+": the SSH handshake failed: ")
		if strings.Contains(err.Error(), waits) {
			t.Errorf("error %q says the tunnel waits", err)
		}
	}
	if n := s.Accepted(); n != 2 {
		t.Errorf("%d connections for 2 dials, want 2", n)
	}
}

// What is refused now is refused at once again, and sshd and fail2ban block an address that keeps
// failing: for a while every request gets the same answer, without a new connection.
func TestTunnelWaitsAfterARefusal(t *testing.T) {
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	rsaSigner, err := ssh.NewSignerFromKey(rsaKey)
	if err != nil {
		t.Fatal(err)
	}
	for name, refuse := range map[string]func(*SSHConfig){
		"the sign-in":                func(cfg *SSHConfig) { cfg.Password = "wrong" },
		"the host key":               func(cfg *SSHConfig) { cfg.HostKeys = []ssh.PublicKey{newSigner(t).PublicKey()} },
		"a revoked host key":         func(cfg *SSHConfig) { cfg.Revoked = cfg.HostKeys },
		"a host key of another type": func(cfg *SSHConfig) { cfg.HostKeys = []ssh.PublicKey{rsaSigner.PublicKey()} },
	} {
		t.Run(name, func(t *testing.T) {
			up := newUpstream(t)
			s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
			cfg := tunnelConfig(s)
			right := *cfg
			refuse(cfg)
			tun, _ := openTunnel(t, cfg)
			_, first := dial(t, tun, up.Listener.Addr().String())
			if first == nil || !strings.HasSuffix(first.Error(), waits) {
				t.Errorf("error %v does not say that the tunnel waits", first)
			}
			// Put right on the SSH server's side: it shows once the wait is over.
			*cfg = right
			for range 3 {
				if _, err := dial(t, tun, up.Listener.Addr().String()); err != first {
					t.Errorf("error while the tunnel waits = %v, want the first one again, %v", err, first)
				}
			}
			if n := s.Accepted(); n != 1 {
				t.Errorf("%d connections while the tunnel waits, want 1", n)
			}
			tun.refusedUntil = time.Now()
			mustFetch(t, tun, up)
		})
	}
}

func TestTunnelReportsRefusedForwarding(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw", Reject: ssh.Prohibited})
	tun, _ := openTunnel(t, tunnelConfig(s))
	_, _, err := fetch(tun, up.URL+"/apisix/admin/routes")
	assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": the SSH server refused to forward to "+
		up.Listener.Addr().String()+" (check AllowTcpForwarding and PermitOpen for deploy in sshd_config, or permitopen in its authorized_keys)")
}

func TestTunnelReportsOtherRejections(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw", Reject: ssh.ResourceShortage})
	tun, _ := openTunnel(t, tunnelConfig(s))
	_, _, err := fetch(tun, up.URL+"/apisix/admin/routes")
	assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": the SSH server could not open a connection to "+
		up.Listener.Addr().String()+": "+testRejectMessage)
}

func TestTunnelReportsAFailedHandshake(t *testing.T) {
	addr := startRawServer(t, func(c net.Conn) {
		io.WriteString(c, "not ssh\r\n")
		c.Close()
	})
	tun, _ := openTunnel(t, &SSHConfig{Addr: addr, User: "deploy", Password: "pw",
		HostKeys: []ssh.PublicKey{newSigner(t).PublicKey()}, HostKeySource: "SSH_HOST_KEY"})
	_, err := dial(t, tun, "127.0.0.1:9180")
	assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+addr+": the SSH handshake failed: ")
}

func TestTunnelGivesUpAfterOneRetry(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw", DropAfterHandshake: true})
	tun, _ := openTunnel(t, tunnelConfig(s))
	_, err := dial(t, tun, up.Listener.Addr().String())
	assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+s.Addr+": the SSH connection was lost: ")
	if n := s.Connections(); n != 2 {
		t.Errorf("%d connections, want 2 (the first and one retry)", n)
	}
}

func TestTunnelReportsNothingListening(t *testing.T) {
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, _ := openTunnel(t, tunnelConfig(s))
	addr := closedAddr(t)
	_, err := dial(t, tun, addr)
	// The test server's words; OpenSSH's are "Connection refused", "Name does not resolve", ...
	assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": nothing answers at "+addr+" on the SSH server's side: dial tcp "+addr+": connect: connection refused")
}

func TestTunnelGivesUpOnATargetTheSSHServerCannotConnectTo(t *testing.T) {
	up := newUpstream(t)
	const blackHole = "192.0.2.1:9180" // TEST-NET-1; the SSH server never answers a request for it
	s := startTestSSHServer(t, testSSHOptions{Password: "pw", Hold: blackHole})
	tun, _ := openTunnel(t, tunnelConfig(s))
	tun.dialTimeout = time.Second

	// The request gives up first: its own reason, as before.
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	_, err := tun.DialContext(ctx, "tcp", blackHole)
	assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": "+context.DeadlineExceeded.Error())

	// The tunnel gives up first.
	_, err = dial(t, tun, blackHole)
	assertTunnelError(t, err, "through SSH to deploy@"+s.Addr+": the SSH server did not connect to "+blackHole+" within 1 s")

	// The SSH connection was not to blame: the next request uses it.
	mustFetch(t, tun, up)
	if n := s.Connections(); n != 1 {
		t.Errorf("%d connections, want 1: the connection outlives a target that does not answer", n)
	}
}

func TestTunnelReportsAnUnreachableSSHServer(t *testing.T) {
	addr := closedAddr(t)
	tun, _ := openTunnel(t, &SSHConfig{Addr: addr, User: "deploy", Password: "pw",
		HostKeys: []ssh.PublicKey{newSigner(t).PublicKey()}, HostKeySource: "SSH_HOST_KEY"})
	_, err := dial(t, tun, "127.0.0.1:9180")
	assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+addr+": cannot connect to the SSH server: ")
}

func TestTunnelReportsASilentServer(t *testing.T) {
	// It accepts the TCP connection and never says a word.
	addr := startRawServer(t, func(c net.Conn) { io.Copy(io.Discard, c) })
	tun, _ := openTunnel(t, &SSHConfig{Addr: addr, User: "deploy", Password: "pw",
		HostKeys: []ssh.PublicKey{newSigner(t).PublicKey()}, HostKeySource: "SSH_HOST_KEY"})
	tun.handshakeTimeout = 200 * time.Millisecond
	_, err := dial(t, tun, "127.0.0.1:9180")
	assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+addr+": the SSH server did not finish the handshake within")
}

func TestTunnelSharesOneConnection(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, _ := openTunnel(t, tunnelConfig(s))
	const n = 20
	start := make(chan struct{})
	errs := make(chan error, n)
	for range n {
		go func() {
			<-start
			status, body, err := fetch(tun, up.URL+"/apisix/admin/routes")
			if err == nil && (status != http.StatusOK || body != adminRoutes) {
				err = errors.New("got " + http.StatusText(status) + " " + body)
			}
			errs <- err
		}()
	}
	close(start)
	for range n {
		if err := <-errs; err != nil {
			t.Error(err)
		}
	}
	if got := s.Connections(); got != 1 {
		t.Errorf("%d connections for %d concurrent fetches, want 1", got, n)
	}
}

func TestTunnelReconnectsAfterTheConnectionDrops(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, _ := openTunnel(t, tunnelConfig(s))
	mustFetch(t, tun, up)
	s.DropAll()
	mustFetch(t, tun, up)
	if n := s.Connections(); n != 2 {
		t.Errorf("%d connections, want 2", n)
	}
}

func TestTunnelDropsAConnectionThatStopsAnsweringKeepalives(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, logs := openTunnel(t, tunnelConfig(s))
	tun.keepaliveInterval, tun.keepaliveTimeout = 50*time.Millisecond, 100*time.Millisecond
	// Connect, not a fetch: no request is in flight when the keepalive drops the connection.
	if _, err := tun.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	s.Silence()
	waitFor(t, "the unanswered keepalive to drop the connection", func() bool {
		return strings.Contains(logs.String(), "did not answer a keepalive")
	})
	mustFetch(t, tun, up)
	if n := s.Connections(); n != 2 {
		t.Errorf("%d connections, want 2", n)
	}
	if line := logs.String(); !strings.Contains(line, "level=WARN msg=\"ssh tunnel connection lost; a new one is opened when the app needs it\" ssh=deploy@"+s.Addr) {
		t.Errorf("log %q does not report the lost connection", line)
	}
}

// The SSH machine lost power, or the network forgot the connection, since the last keepalive.
func TestTunnelReplacesAConnectionThatFellSilent(t *testing.T) {
	up := newUpstream(t)
	silent := func(t *testing.T) (*testSSHServer, *tunnel, *syncBuffer) {
		s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
		tun, logs := openTunnel(t, tunnelConfig(s))
		tun.dialTimeout = time.Second
		if _, err := tun.Connect(context.Background()); err != nil {
			t.Fatal(err)
		}
		s.Silence()
		return s, tun, logs
	}
	t.Run("the server is back", func(t *testing.T) {
		s, tun, logs := silent(t)
		mustFetch(t, tun, up)
		if n := s.Connections(); n != 2 {
			t.Errorf("%d connections, want 2", n)
		}
		if out := logs.String(); !strings.Contains(out, "error=\"the SSH server stopped answering\"") {
			t.Errorf("the log does not say why the connection was replaced:\n%s", out)
		}
	})
	t.Run("the server is gone", func(t *testing.T) {
		s, tun, _ := silent(t)
		s.listener.Close()
		_, err := dial(t, tun, up.Listener.Addr().String())
		assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+s.Addr+": cannot connect to the SSH server: ")
	})
}

// slowLink is a network path to addr that carries perSecond bytes each second towards whoever
// connects to it, and queues what is beyond, as a narrow uplink does.
func slowLink(t *testing.T, addr string, perSecond int) string {
	t.Helper()
	type packet struct {
		data []byte
		due  time.Time
	}
	return startRawServer(t, func(near net.Conn) {
		defer near.Close()
		far, err := net.Dial("tcp", addr)
		if err != nil {
			return
		}
		go func() {
			io.Copy(far, near)
			far.Close()
		}()
		queue := make(chan packet, 10_000)
		go func() {
			defer close(queue)
			for free := time.Now(); ; {
				b := make([]byte, 16<<10)
				n, err := far.Read(b)
				if err != nil {
					return
				}
				if now := time.Now(); free.Before(now) {
					free = now
				}
				free = free.Add(time.Duration(n) * time.Second / time.Duration(perSecond))
				queue <- packet{b[:n], free}
			}
		}()
		for p := range queue {
			time.Sleep(time.Until(p.due))
			near.Write(p.data)
		}
	})
}

// Both end the same way on the channel, with io.EOF. HTTP takes that for the end of an answer without a
// length, so it stays as it is when it came from the target.
func TestTunnelConnectionTellsALostSSHConnectionFromATargetThatHangsUp(t *testing.T) {
	hangsUp := startRawServer(t, func(conn net.Conn) { conn.Close() })
	stays := startRawServer(t, func(conn net.Conn) { io.Copy(io.Discard, conn) })
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, _ := openTunnel(t, tunnelConfig(s))
	buf := make([]byte, 1)

	conn, err := dial(t, tun, hangsUp)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Read(buf); err != io.EOF {
		t.Errorf("the target hung up: Read says %v, want io.EOF itself", err)
	}

	if conn, err = dial(t, tun, stays); err != nil {
		t.Fatal(err)
	}
	s.DropAll()
	_, err = conn.Read(buf)
	assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+s.Addr+": the SSH connection was lost: ")
	_, err = conn.Write(buf)
	assertTunnelErrorPrefix(t, err, "through SSH to deploy@"+s.Addr+": the SSH connection was lost: ")
}

// On a slow link the reply to a keepalive waits behind a large answer. That connection is busy, not
// dead.
func TestTunnelKeepsABusyConnectionWhoseKeepaliveReplyIsLate(t *testing.T) {
	const size = 4 << 20
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Write(make([]byte, size))
	}))
	defer up.Close()
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	cfg := tunnelConfig(s)
	cfg.Addr = slowLink(t, s.Addr, 2<<20)
	tun, logs := openTunnel(t, cfg)
	tun.keepaliveInterval, tun.keepaliveTimeout = 200*time.Millisecond, 400*time.Millisecond
	_, body, err := fetch(tun, up.URL)
	if err != nil || len(body) != size {
		t.Errorf("read %d of %d bytes, %v; log:\n%s", len(body), size, err, logs.String())
	}
}

func TestTunnelOffersOnlyTheGivenHostKeyAlgorithms(t *testing.T) {
	up := newUpstream(t)
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	rsaSigner, err := ssh.NewSignerFromKey(rsaKey)
	if err != nil {
		t.Fatal(err)
	}
	ed25519Signer := newSigner(t)
	// Left to itself, the client prefers the RSA key.
	s := startTestSSHServer(t, testSSHOptions{Password: "pw", HostKeys: []ssh.Signer{rsaSigner, ed25519Signer}})
	cfg := tunnelConfig(s)
	cfg.HostKeys = []ssh.PublicKey{ed25519Signer.PublicKey()}
	tun, _ := openTunnel(t, cfg)
	mustFetch(t, tun, up)
}

func TestTunnelPassesTheNameUnresolved(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, _ := openTunnel(t, tunnelConfig(s))
	_, port, _ := net.SplitHostPort(up.Listener.Addr().String())
	dial(t, tun, "localhost:"+port)
	if got, want := s.Requested(), []string{"localhost:" + port}; !slices.Equal(got, want) {
		t.Errorf("the SSH server was asked for %q, want %q", got, want)
	}
}

func TestTunnelConnectReturnsThePresentedHostKey(t *testing.T) {
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, _ := openTunnel(t, tunnelConfig(s))
	for range 2 {
		key, err := tun.Connect(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(key.Marshal(), s.HostKey().Marshal()) {
			t.Errorf("Connect returned %s, want the server's %s", ssh.FingerprintSHA256(key), ssh.FingerprintSHA256(s.HostKey()))
		}
	}
	if n := s.Connections(); n != 1 {
		t.Errorf("%d connections, want 1: the second Connect uses the open one", n)
	}
}

func TestTunnelAfterClose(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	tun, logs := openTunnel(t, tunnelConfig(s))
	mustFetch(t, tun, up)
	if err := tun.Close(); err != nil {
		t.Fatal(err)
	}
	want := "through SSH to deploy@" + s.Addr + ": the tunnel is closed"
	_, err := dial(t, tun, up.Listener.Addr().String())
	assertTunnelError(t, err, want)
	_, err = tun.Connect(context.Background())
	assertTunnelError(t, err, want)
	if strings.Contains(logs.String(), "connection lost") {
		t.Errorf("closing the tunnel logged a lost connection: %q", logs.String())
	}
}
