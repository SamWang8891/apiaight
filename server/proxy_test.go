package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"net/http/httputil"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
)

// seen is what the fake APISIX received.
type seen struct {
	Method   string
	URI      string
	Host     string
	Header   http.Header
	Body     string
	BodySize int
}

type upstream struct {
	*httptest.Server
	mu   sync.Mutex
	reqs []seen
}

func (u *upstream) count() int {
	u.mu.Lock()
	defer u.mu.Unlock()
	return len(u.reqs)
}

func (u *upstream) last(t *testing.T) seen {
	t.Helper()
	u.mu.Lock()
	defer u.mu.Unlock()
	if len(u.reqs) == 0 {
		t.Fatal("nothing reached APISIX")
	}
	return u.reqs[len(u.reqs)-1]
}

// newUpstream is a fake Admin API: it records each request and answers like APISIX with CORS on.
func newUpstream(t *testing.T) *upstream {
	t.Helper()
	u := &upstream{}
	u.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/apisix/admin/cutoff" { // the connection breaks in the middle of the request
			conn, _, _ := w.(http.Hijacker).Hijack()
			_ = conn.Close()
			return
		}
		body, _ := io.ReadAll(r.Body)
		u.mu.Lock()
		u.reqs = append(u.reqs, seen{r.Method, r.RequestURI, r.Host, r.Header.Clone(), string(body), len(body)})
		u.mu.Unlock()
		w.Header().Set("Server", "APISIX/3.20.0")
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Credentials", "true")
		w.Header().Set("Access-Control-Expose-Headers", "*")
		w.Header().Set("Access-Control-Max-Age", "3600")
		w.Header().Set("Content-Type", "application/json")
		// Something behind the proxy tries to pass for apiaight's own refusal, and sends its own
		// copies of two security headers.
		w.Header().Set("X-Apiaight-Refusal", "header")
		w.Header().Set("Content-Security-Policy", "default-src *")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		if r.URL.Path == "/apisix/admin/truncated" {
			conn, buf, _ := w.(http.Hijacker).Hijack()
			_, _ = buf.WriteString("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{\"total\"")
			_ = buf.Flush()
			_ = conn.Close()
			return
		}
		switch r.URL.Path {
		case "/apisix/admin/hangup", "/apisix/admin/goodbye": // the connection breaks before an answer
			if r.URL.Path == "/apisix/admin/goodbye" { // and no other is taken
				_ = u.Listener.Close()
			}
			conn, _, _ := w.(http.Hijacker).Hijack()
			_ = conn.Close()
			return
		case "/apisix/admin/stuck": // no answer, until the proxy gives up
			<-r.Context().Done()
			return
		}
		var code int
		if _, err := fmt.Sscanf(r.URL.Path, "/apisix/admin/status/%d", &code); err == nil {
			w.WriteHeader(code)
			_, _ = io.WriteString(w, `{"error_msg":"apiaight: the upstream says so"}`)
			return
		}
		if r.URL.Path == "/apisix/admin/routes/missing" {
			w.WriteHeader(404)
			_, _ = io.WriteString(w, `{"message":"Key not found"}`)
			return
		}
		_, _ = io.WriteString(w, `{"total":0,"list":[]}`)
	}))
	t.Cleanup(u.Close)
	return u
}

// appRequest is a request as the app at http://127.0.0.1:8080 sends it: the proxy header, the
// Sec-Fetch-Site a browser adds, and (for anything but GET and HEAD) the Origin a browser adds.
func appRequest(method, target string, body io.Reader) *http.Request {
	r := request(method, target, body)
	r.Header.Set("X-Apiaight-Request", "1")
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	if method != "GET" && method != "HEAD" {
		r.Header.Set("Origin", pageOrig)
	}
	return r
}

func TestProxyForwardsMethodPathQueryAndBody(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	for _, method := range []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
		body := ""
		if method == "POST" || method == "PUT" || method == "PATCH" {
			body = `{"uri":"/a","plugins":{"x":{"k":"v"}}}`
		}
		r := appRequest(method, "/apisix/admin/routes/r%201?page=2&page_size=500&a=%2F", strings.NewReader(body))
		w := serve(h, r)
		if w.Code != 200 {
			t.Errorf("%s = %d (%s)", method, w.Code, w.Body)
			continue
		}
		got := up.last(t)
		if got.Method != method || got.URI != "/apisix/admin/routes/r%201?page=2&page_size=500&a=%2F" || got.Body != body {
			t.Errorf("%s: APISIX saw %s %s body %q", method, got.Method, got.URI, got.Body)
		}
		if host := mustParse(t, up.URL).Host; got.Host != host {
			t.Errorf("%s: APISIX saw Host %q, want %q", method, got.Host, host)
		}
		if got.Header.Get("X-Apiaight-Request") != "" {
			t.Errorf("%s: X-Apiaight-Request reached APISIX", method)
		}
	}
	serve(h, appRequest("GET", "/apisix/admin", nil))
	if got := up.last(t).URI; got != "/apisix/admin" {
		t.Errorf("bare /apisix/admin reached APISIX as %q", got)
	}
}

func TestProxyKeepsTheAdminURLPathPrefix(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL+"/gw/", nil))
	serve(h, appRequest("GET", "/apisix/admin/routes?x=1", nil))
	if got := up.last(t).URI; got != "/gw/apisix/admin/routes?x=1" {
		t.Errorf("APISIX saw %q", got)
	}
}

func TestProxyPassesStatusBodyAndHeadersButNotCORS(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	w := serve(h, appRequest("GET", "/apisix/admin/routes/missing", nil))
	if w.Code != 404 || w.Body.String() != `{"message":"Key not found"}` {
		t.Errorf("got %d %q, want APISIX's 404 and body", w.Code, w.Body)
	}
	if w.Header().Get("Server") != "APISIX/3.20.0" || w.Header().Get("Content-Type") != "application/json" {
		t.Errorf("APISIX's headers did not pass: %v", w.Header())
	}
	for name := range w.Header() {
		if strings.HasPrefix(name, "Access-Control-") {
			t.Errorf("%s passed through", name)
		}
	}
	if cc := w.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("Cache-Control %q, want no-store", cc)
	}
	assertSecurityHeaders(t, "proxied", w.Header())
}

// APISIX answers 100 Continue to a request that asks for it, as curl does with a body over 1 MiB. Go's
// reverse proxy passes that on and then clears every header set for the final answer.
func TestProxySecurityHeadersAfter100Continue(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	srv := httptest.NewServer(h)
	defer srv.Close()
	r, err := http.NewRequest("PUT", srv.URL+"/apisix/admin/routes/r1", strings.NewReader(`{"uri":"/a"}`))
	if err != nil {
		t.Fatal(err)
	}
	r.Header.Set("X-Apiaight-Request", "1")
	r.Header.Set("Expect", "100-continue")
	continued := false
	r = r.WithContext(httptrace.WithClientTrace(r.Context(), &httptrace.ClientTrace{Got100Continue: func() { continued = true }}))
	transport := &http.Transport{ExpectContinueTimeout: 10 * time.Second}
	defer transport.CloseIdleConnections()
	res, err := transport.RoundTrip(r)
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	if !continued || res.StatusCode != 200 {
		t.Errorf("100 Continue %v, status %d; want both it and 200", continued, res.StatusCode)
	}
	assertSecurityHeaders(t, "after 100 Continue", res.Header)
}

func TestProxyServerKeyReplacesTheClientKey(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	r := appRequest("GET", "/apisix/admin/routes?api_key=client-q&page=1&API_KEY=client-q2&api_keys=keep", nil)
	r.Header.Set("X-API-KEY", "client-key")
	r.Header.Add("x-api-key", "client-key-2")
	serve(h, r)
	got := up.last(t)
	if keys := got.Header.Values("X-Api-Key"); len(keys) != 1 || keys[0] != serverKey {
		t.Errorf("APISIX saw X-API-KEY %q, want only the server key", keys)
	}
	if got.URI != "/apisix/admin/routes?page=1&api_keys=keep" {
		t.Errorf("APISIX saw %q: the client's api_key query arguments must go, the rest stay", got.URI)
	}

	serve(h, appRequest("GET", "/apisix/admin/routes", nil))
	if keys := up.last(t).Header.Values("X-Api-Key"); len(keys) != 1 || keys[0] != serverKey {
		t.Errorf("no client key: APISIX saw X-API-KEY %q, want the server key", keys)
	}
}

func TestProxyWithoutServerKeyPassesTheClientKey(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	r := appRequest("GET", "/apisix/admin/routes?api_key=client-q", nil)
	r.Header.Set("X-API-KEY", "client-key")
	serve(h, r)
	got := up.last(t)
	if keys := got.Header.Values("X-Api-Key"); len(keys) != 1 || keys[0] != "client-key" {
		t.Errorf("APISIX saw X-API-KEY %q, want the client's", keys)
	}
	if got.URI != "/apisix/admin/routes?api_key=client-q" {
		t.Errorf("APISIX saw %q", got.URI)
	}
}

func TestProxyNeverForwardsAuthorizationOrCookie(t *testing.T) {
	up := newUpstream(t)
	for _, cfg := range []Config{
		testConfig(t, up.URL, nil),
		testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}),
		basicAuthConfig(t, up.URL),
	} {
		h, _ := server(t, cfg)
		r := appRequest("POST", "/apisix/admin/routes", strings.NewReader("{}"))
		r.SetBasicAuth("ops", "s3cret pw")
		r.Header.Set("Cookie", "x_api_key=cookie-key; other=1")
		if w := serve(h, r); w.Code != 200 {
			t.Fatalf("POST = %d %s", w.Code, w.Body)
		}
		got := up.last(t)
		if got.Header.Get("Authorization") != "" || got.Header.Get("Cookie") != "" {
			t.Errorf("APISIX saw Authorization %q, Cookie %q", got.Header.Get("Authorization"), got.Header.Get("Cookie"))
		}
	}
}

// APISIX takes the client's address from the header its real_ip_header names (X-Real-IP by default) on
// a connection from 127.0.0.1, as through an SSH tunnel, and checks allow_admin against it. A reverse
// proxy in front of apiaight puts the browser's address there, and a client can put any.
func TestProxyNeverForwardsTheBrowsersAddress(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	r := appRequest("GET", "/apisix/admin/routes", nil)
	r.Header.Set("X-API-KEY", "client-key")
	names := []string{
		"X-Real-IP", "X-Client-IP", "True-Client-IP", "CF-Connecting-IP", "CF-Connecting-IPv6", "CF-Pseudo-IPv4",
		"X-Azure-ClientIP", "X-Azure-SocketIP", "X-Envoy-External-Address", "CloudFront-Viewer-Address", "X-Remote-Addr",
		"X-Original-Forwarded-For", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "Forwarded",
	}
	for _, name := range names {
		r.Header.Set(name, "203.0.113.9")
	}
	r.Header.Set("Traceparent", "00-1-1-01")
	serve(h, r)
	got := up.last(t).Header
	for _, name := range names {
		if got.Get(name) != "" {
			t.Errorf("APISIX saw %s: %s", name, got.Get(name))
		}
	}
	if got.Get("X-API-KEY") != "client-key" || got.Get("Traceparent") != "00-1-1-01" {
		t.Errorf("APISIX saw X-API-KEY %q and Traceparent %q, want the client's", got.Get("X-API-KEY"), got.Get("Traceparent"))
	}
}

func TestProxyOnlyAdminPathsAndCleanOnes(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	for _, path := range []string{
		"/apisix/other", "/apisix/adminx", "/apisix/admin/../../ui/", "/apisix/admin/%2e%2e/%2e%2e/ui/",
		"/apisix/admin/routes/..%2F..%2F..%2Fui", "/apisix/admin/./routes", "/apisix/admin/routes/.",
	} {
		w := serve(h, appRequest("GET", path, nil))
		if w.Code != 404 {
			t.Errorf("GET %s = %d, want 404", path, w.Code)
		}
	}
	if n := up.count(); n != 0 {
		t.Errorf("%d of those reached APISIX", n)
	}
}

func TestProxyRefusesOtherMethods(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	for _, method := range []string{"TRACE", "PROPFIND", "CONNECT"} {
		w := serve(h, appRequest(method, "/apisix/admin/routes", nil))
		if w.Code != 405 {
			t.Errorf("%s = %d, want 405", method, w.Code)
		}
		if allow := w.Header().Get("Allow"); allow != "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS" {
			t.Errorf("%s: Allow %q", method, allow)
		}
	}
	if n := up.count(); n != 0 {
		t.Errorf("%d of those reached APISIX", n)
	}
}

// mayHaveChanged ends the answer to a write that APISIX may have carried out.
const mayHaveChanged = "; a change may have been made all the same"

// bodyFor is the body the app sends with method: none with a read or a delete.
func bodyFor(method string) io.Reader {
	if method == "GET" || method == "DELETE" {
		return nil
	}
	return strings.NewReader(`{"uri":"/a"}`)
}

func errorMsg(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	var body struct {
		ErrorMsg string `json:"error_msg"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("body %q is not JSON: %v", w.Body, err)
	}
	return body.ErrorMsg
}

// A write that was sent and got no answer may have been carried out: "cannot reach APISIX" would say
// that nothing happened.
func TestProxyTellsARequestWithoutAnAnswerFromOneNeverSent(t *testing.T) {
	up := newUpstream(t)
	h, logs := server(t, testConfig(t, up.URL, nil))
	h.(*handler).proxy.(*httputil.ReverseProxy).Transport.(adminTransport).ResponseHeaderTimeout = time.Second
	host := up.Listener.Addr().String()
	for _, tc := range []struct{ method, path, want string }{
		{"PUT", "hangup", "apiaight: the connection to the APISIX Admin API at " + host + " broke before APISIX answered: EOF" + mayHaveChanged},
		{"DELETE", "hangup", "apiaight: the connection to the APISIX Admin API at " + host + " broke before APISIX answered: EOF" + mayHaveChanged},
		{"GET", "hangup", "apiaight: the connection to the APISIX Admin API at " + host + " broke before APISIX answered: EOF"},
		{"POST", "stuck", "apiaight: the APISIX Admin API at " + host + " did not answer within 1 s" + mayHaveChanged},
		{"GET", "stuck", "apiaight: the APISIX Admin API at " + host + " did not answer within 1 s"},
	} {
		n := up.count()
		w := serve(h, appRequest(tc.method, "/apisix/admin/"+tc.path+"?api_key=query-secret", bodyFor(tc.method)))
		if got := errorMsg(t, w); w.Code != 502 || got != tc.want {
			t.Errorf("%s %s: %d\n got %q\nwant %q", tc.method, tc.path, w.Code, got, tc.want)
		}
		if got := w.Header().Get("X-Apiaight-Refusal"); got != "upstream" {
			t.Errorf("%s %s: X-Apiaight-Refusal = %q, want upstream", tc.method, tc.path, got)
		}
		if got := up.count() - n; got != 1 {
			t.Errorf("%s %s reached APISIX %d times, want once", tc.method, tc.path, got)
		}
	}
	for _, tc := range []struct {
		what, method, path string
		body               io.Reader
	}{
		{"a write that broke off in the middle", "PUT", "cutoff", strings.NewReader(strings.Repeat("x", 9<<20))},
		{"a read that Go repeats on another connection, and gets none", "GET", "goodbye", nil},
		{"a write that was never sent", "PUT", "routes/r1", bodyFor("PUT")},
	} {
		serve(h, appRequest("GET", "/apisix/admin/routes", nil)) // leaves a connection for the next, while APISIX is there
		w := serve(h, appRequest(tc.method, "/apisix/admin/"+tc.path, tc.body))
		if got := errorMsg(t, w); w.Code != 502 || !strings.HasPrefix(got, "apiaight: cannot reach the APISIX Admin API at "+host+": ") || strings.Contains(got, mayHaveChanged) {
			t.Errorf("%s: %d %q", tc.what, w.Code, got)
		}
	}
	if strings.Contains(logs.String(), "query-secret") {
		t.Errorf("the log holds the query:\n%s", logs)
	}
}

func TestProxyUpstreamDown(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	_ = l.Close()
	h, logs := server(t, testConfig(t, "http://"+addr, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	w := serve(h, appRequest("GET", "/apisix/admin/routes?api_key=query-secret", nil))
	assertErrorMsg(t, w, 502, "apiaight: cannot reach the APISIX Admin API at "+addr+": ")
	assertSecurityHeaders(t, "502", w.Header())
	if strings.Contains(w.Body.String(), "query-secret") || strings.Contains(logs.String(), "query-secret") {
		t.Errorf("the query string leaked: body %s, logs %s", w.Body, logs)
	}
}

func TestProxyRequiresTheApiaightHeader(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	for _, value := range []string{"", "0", "true"} {
		for _, method := range []string{"GET", "POST", "DELETE", "OPTIONS"} {
			r := appRequest(method, "/apisix/admin/routes", strings.NewReader("{}"))
			r.Header.Del("X-Apiaight-Request")
			if value != "" {
				r.Header.Set("X-Apiaight-Request", value)
			}
			w := serve(h, r)
			assertErrorMsg(t, w, 403, "apiaight: missing X-Apiaight-Request header")
			assertNoCORS(t, w)
		}
	}
	if n := up.count(); n != 0 {
		t.Errorf("%d requests without the header reached APISIX", n)
	}
	// Static files and config.json never need it.
	for _, path := range []string{"/", "/config.json", "/favicon.ico", "/site.webmanifest"} {
		if w := serve(h, request("GET", path, nil)); w.Code != 200 {
			t.Errorf("GET %s without the header = %d, want 200", path, w.Code)
		}
	}
}

func assertNoCORS(t *testing.T, w *httptest.ResponseRecorder) {
	t.Helper()
	for name := range w.Header() {
		if strings.HasPrefix(name, "Access-Control-") {
			t.Errorf("response carries %s", name)
		}
	}
}

func TestProxyRefusesOtherOrigins(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	for _, origin := range []string{"http://evil.example", "http://127.0.0.1:9999", "http://localhost:8080", "null", "file://", "http://127.0.0.1:8080/x", "garbage"} {
		for _, method := range []string{"GET", "POST", "OPTIONS"} {
			r := appRequest(method, "/apisix/admin/routes", strings.NewReader("{}"))
			r.Header.Set("Origin", origin)
			if method == "OPTIONS" {
				// A CORS preflight: no custom header, only the request for it.
				r.Header.Del("X-Apiaight-Request")
				r.Header.Set("Access-Control-Request-Method", "POST")
				r.Header.Set("Access-Control-Request-Headers", "x-apiaight-request,content-type")
			}
			w := serve(h, r)
			if w.Code != 403 {
				t.Errorf("%s with Origin %q = %d, want 403", method, origin, w.Code)
			}
			assertNoCORS(t, w)
		}
	}
	if n := up.count(); n != 0 {
		t.Errorf("%d cross-origin requests reached APISIX", n)
	}
}

func TestProxyRefusesCrossSiteFetches(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	for _, site := range []string{"cross-site", "same-site"} {
		r := appRequest("POST", "/apisix/admin/routes", strings.NewReader("{}"))
		r.Header.Set("Sec-Fetch-Site", site)
		w := serve(h, r)
		assertErrorMsg(t, w, 403, "apiaight: refused a request from another site")
	}
	if n := up.count(); n != 0 {
		t.Errorf("%d cross-site requests reached APISIX", n)
	}
}

func TestProxyLetsTheAppsOwnRequestsThrough(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey, "ALLOWED_HOSTS": "admin.example.com"}))
	for _, tc := range []struct{ host, origin, site string }{
		{pageHost, "", "same-origin"},
		{pageHost, pageOrig, "same-origin"},
		{pageHost, pageOrig, ""},
		{pageHost, "", "none"},
		{"[::1]:8080", "http://[::1]:8080", "same-origin"},
		{"localhost:8080", "http://LOCALHOST:8080", "same-origin"},
		// Behind a TLS-terminating reverse proxy that passes the Host through.
		{"admin.example.com", "https://admin.example.com", "same-origin"},
		{"admin.example.com:443", "https://admin.example.com", "same-origin"},
		{"admin.example.com", "http://admin.example.com:80", ""},
	} {
		for _, method := range []string{"GET", "PUT", "DELETE"} {
			r := appRequest(method, "/apisix/admin/routes/r1", strings.NewReader("{}"))
			r.Host = tc.host
			r.Header.Del("Origin")
			if tc.origin != "" {
				r.Header.Set("Origin", tc.origin)
			}
			r.Header.Del("Sec-Fetch-Site")
			if tc.site != "" {
				r.Header.Set("Sec-Fetch-Site", tc.site)
			}
			if w := serve(h, r); w.Code != 200 {
				t.Errorf("%s Host %q Origin %q Sec-Fetch-Site %q = %d %s", method, tc.host, tc.origin, tc.site, w.Code, w.Body)
			}
		}
	}
	// The same names with a port the Origin does not have, or the other way round.
	for _, tc := range []struct{ host, origin string }{
		{"admin.example.com:8443", "https://admin.example.com"},
		{"admin.example.com", "https://admin.example.com:8443"},
		{"admin.example.com", "http://admin.example.com:8080"},
	} {
		r := appRequest("PUT", "/apisix/admin/routes/r1", strings.NewReader("{}"))
		r.Host = tc.host
		r.Header.Set("Origin", tc.origin)
		if w := serve(h, r); w.Code != 403 {
			t.Errorf("Host %q Origin %q = %d, want 403", tc.host, tc.origin, w.Code)
		}
	}
}

func TestOriginRefusalNamesBothSides(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	r := appRequest("POST", "/apisix/admin/routes", strings.NewReader("{}"))
	r.Header.Set("Origin", "http://evil.example")
	w := serve(h, r)
	assertErrorMsg(t, w, 403, "apiaight: refused a request from another origin")
	var body map[string]string
	_ = json.Unmarshal(w.Body.Bytes(), &body)
	if !strings.Contains(body["error_msg"], "http://evil.example") || !strings.Contains(body["error_msg"], pageHost) {
		t.Errorf("error_msg %q does not name the Origin and the Host", body["error_msg"])
	}
}

func TestProxyTransportHasNoEnvironmentProxy(t *testing.T) {
	rp, ok := newProxy(testConfig(t, adminURL, nil), nil, slog.New(slog.DiscardHandler)).(*httputil.ReverseProxy)
	if !ok {
		t.Fatal("newProxy is not a *httputil.ReverseProxy")
	}
	if tr, ok := rp.Transport.(adminTransport); !ok || tr.Proxy != nil {
		t.Errorf("the Admin API transport has a Proxy function: requests could go to HTTP_PROXY")
	}
}

// APISIX closes an idle connection after 60 s (its keepalive_timeout). Go repeats a read sent in that
// instant, but not a save, which would fail.
func TestProxyDropsIdleConnectionsBeforeAPISIXDoes(t *testing.T) {
	rp := newProxy(testConfig(t, adminURL, nil), nil, slog.New(slog.DiscardHandler)).(*httputil.ReverseProxy)
	if got := rp.Transport.(adminTransport).IdleConnTimeout; got <= 0 || got > 45*time.Second {
		t.Errorf("idle connections are kept for %v, want well under 60 s", got)
	}
}

// Go takes a write with an Idempotency-Key for one it may repeat on a new connection. APISIX knows no such
// header and would carry it out twice, and "a change may have been made" would be left out of the answer
// when that new connection fails.
func TestProxyNeverRepeatsAWriteWithAnIdempotencyKey(t *testing.T) {
	for _, name := range []string{"Idempotency-Key", "X-Idempotency-Key"} {
		var deletes atomic.Int32
		up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == "DELETE" {
				deletes.Add(1)
				conn, _, err := http.NewResponseController(w).Hijack()
				if err == nil {
					_ = conn.Close()
				}
				return
			}
			_, _ = io.WriteString(w, `{"total":0,"list":[]}`)
		}))
		defer up.Close()
		h, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
		if w := serve(h, appRequest("GET", "/apisix/admin/routes", nil)); w.Code != 200 { // the connection is kept
			t.Fatalf("GET: %d %s", w.Code, w.Body)
		}
		req := appRequest("DELETE", "/apisix/admin/routes/r1", nil)
		req.Header.Set(name, "abc")
		w := serve(h, req)
		if got := deletes.Load(); got != 1 {
			t.Errorf("%s: DELETE reached APISIX %d times, want once", name, got)
		}
		if !strings.Contains(w.Body.String(), "may have been made") {
			t.Errorf("%s: the answer %s does not say that the change may have been made", name, w.Body)
		}
	}
}

// TestProxyIgnoresHTTPProxy sets HTTP_PROXY in a child process (Go reads it once per process) and
// sends a request for an Admin API on a name that does not resolve. Through the environment's proxy
// it would reach the fake forward proxy and succeed; straight, it fails to look the name up.
func TestProxyIgnoresHTTPProxy(t *testing.T) {
	if os.Getenv("APIAIGHT_PROXY_ENV_CHILD") == "1" {
		proxyEnvChild(t)
		return
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestProxyIgnoresHTTPProxy$", "-test.count=1", "-test.v")
	cmd.Env = append(os.Environ(), "APIAIGHT_PROXY_ENV_CHILD=1")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("child process: %v\n%s", err, out)
	}
}

func proxyEnvChild(t *testing.T) {
	var reached atomic.Int32
	forward := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached.Add(1)
		_, _ = io.WriteString(w, `{"total":0,"list":[]}`)
	}))
	defer forward.Close()
	for _, name := range []string{"HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"} {
		t.Setenv(name, forward.URL)
	}
	t.Setenv("NO_PROXY", "")
	t.Setenv("no_proxy", "")
	h, _ := server(t, testConfig(t, "http://apisix.invalid:9180", map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	w := serve(h, appRequest("GET", "/apisix/admin/routes", nil))
	if n := reached.Load(); n != 0 {
		t.Fatalf("%d request(s) with the server key went to HTTP_PROXY", n)
	}
	assertErrorMsg(t, w, 502, "apiaight: cannot reach the APISIX Admin API at apisix.invalid:9180: ")
	if !strings.Contains(w.Body.String(), "apisix.invalid") {
		t.Errorf("502 body %s does not show the direct lookup of the Admin API's name", w.Body)
	}
}

func assertRefusal(t *testing.T, label string, w *httptest.ResponseRecorder, reason string) {
	t.Helper()
	if got := w.Header().Values("X-Apiaight-Refusal"); len(got) != 1 || got[0] != reason {
		t.Errorf("%s: X-Apiaight-Refusal %q, want exactly %q", label, got, reason)
	}
}

// Every answer the server makes itself on the Admin API path says so, with a reason word the app
// can rely on (an error_msg starting "apiaight: " could come from anywhere).
func TestServerRefusalsAreMarked(t *testing.T) {
	up := newUpstream(t)
	keyed, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	auth, _ := server(t, basicAuthConfig(t, up.URL))
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	down := "http://" + l.Addr().String()
	_ = l.Close()
	unreachable, _ := server(t, testConfig(t, down, nil))

	noHeader := appRequest("GET", "/apisix/admin/routes", nil)
	noHeader.Header.Del("X-Apiaight-Request")
	otherOrigin := appRequest("POST", "/apisix/admin/routes", strings.NewReader("{}"))
	otherOrigin.Header.Set("Origin", "http://evil.example")
	otherSite := appRequest("POST", "/apisix/admin/routes", strings.NewReader("{}"))
	otherSite.Header.Set("Sec-Fetch-Site", "cross-site")
	otherHost := appRequest("GET", "/apisix/admin/routes", nil)
	otherHost.Host = "evil.example"
	for _, tc := range []struct {
		label  string
		h      http.Handler
		r      *http.Request
		status int
		reason string
	}{
		{"no X-Apiaight-Request", keyed, noHeader, 403, "header"},
		{"another Origin", keyed, otherOrigin, 403, "origin"},
		{"Sec-Fetch-Site cross-site", keyed, otherSite, 403, "origin"},
		{"another Host", keyed, otherHost, 403, "host"},
		{"no Basic auth", auth, appRequest("GET", "/apisix/admin/routes", nil), 401, "auth"},
		{"a dot segment", keyed, appRequest("GET", "/apisix/admin/../ui/", nil), 404, "path"},
		{"another method", keyed, appRequest("TRACE", "/apisix/admin/routes", nil), 405, "method"},
		{"APISIX down", unreachable, appRequest("GET", "/apisix/admin/routes", nil), 502, "upstream"},
	} {
		w := serve(tc.h, tc.r)
		if w.Code != tc.status {
			t.Errorf("%s: status %d, want %d", tc.label, w.Code, tc.status)
		}
		assertRefusal(t, tc.label, w, tc.reason)
	}
	if n := up.count(); n != 0 {
		t.Errorf("%d refused requests reached APISIX", n)
	}
}

// What APISIX (or anything behind the proxy) answers is never marked, even when it sends the header.
func TestProxiedErrorsAreNeverMarked(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	for _, path := range []string{"/apisix/admin/status/401", "/apisix/admin/status/403", "/apisix/admin/status/502", "/apisix/admin/routes"} {
		w := serve(h, appRequest("GET", path, nil))
		if want := map[bool]int{true: 200}[path == "/apisix/admin/routes"]; want != 0 && w.Code != want {
			t.Errorf("GET %s = %d", path, w.Code)
		}
		if got := w.Header().Values("X-Apiaight-Refusal"); len(got) != 0 {
			t.Errorf("GET %s (proxied, status %d) carries X-Apiaight-Refusal %q", path, w.Code, got)
		}
	}
	if n := up.count(); n != 4 {
		t.Errorf("%d requests reached APISIX, want 4", n)
	}
}

func TestProxyRefusesBodiesOver16MiB(t *testing.T) {
	up := newUpstream(t)
	h, _ := server(t, testConfig(t, up.URL, nil))
	big := strings.Repeat("x", maxBodyBytes+1)

	// Announced by Content-Length (as browsers send it): refused before anything is forwarded.
	w := serve(h, appRequest("PUT", "/apisix/admin/protos/p1", strings.NewReader(big)))
	assertErrorMsg(t, w, 413, "apiaight: the request body is larger than 16 MiB")
	assertRefusal(t, "Content-Length", w, "size")
	if n := up.count(); n != 0 {
		t.Errorf("%d oversized requests reached APISIX", n)
	}

	// Streamed without a length: cut off at the limit, answered the same.
	r := appRequest("PUT", "/apisix/admin/protos/p1", io.MultiReader(strings.NewReader(big)))
	r.ContentLength = -1
	w = serve(h, r)
	assertErrorMsg(t, w, 413, "apiaight: the request body is larger than 16 MiB")
	assertRefusal(t, "streamed", w, "size")

	// Exactly the limit passes.
	w = serve(h, appRequest("PUT", "/apisix/admin/protos/p1", strings.NewReader(big[:maxBodyBytes])))
	if w.Code != 200 || up.last(t).BodySize != maxBodyBytes {
		t.Errorf("a 16 MiB body: %d, APISIX saw %d bytes", w.Code, up.last(t).BodySize)
	}
}

// The reverse proxy's own messages (a broken answer from APISIX) go through slog, at WARN.
func TestProxyLogsThroughSlog(t *testing.T) {
	up := newUpstream(t)
	h, logs := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	r := appRequest("GET", "/apisix/admin/truncated?api_key=query-secret", nil)
	r.Header.Set("Cookie", "cookie-secret")
	serve(h, r)
	out := logs.String()
	if !strings.Contains(out, "level=WARN") || !strings.Contains(out, "ReverseProxy read error during body copy") {
		t.Errorf("the proxy's own message is not in the slog output:\n%s", out)
	}
	for _, secret := range []string{serverKey, "query-secret", "cookie-secret"} {
		if strings.Contains(out, secret) {
			t.Errorf("the log holds %q:\n%s", secret, out)
		}
	}
}

// failingBody gives some bytes, then fails as a client's body does when it outlasts the read
// timeout.
type failingBody struct{ sent bool }

func (b *failingBody) Read(p []byte) (int, error) {
	if !b.sent {
		b.sent = true
		return copy(p, `{"uri":"/`), nil
	}
	return 0, &net.OpError{Op: "read", Net: "tcp", Source: &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 8080},
		Addr: &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 50000}, Err: os.ErrDeadlineExceeded}
}

// The fixed answer to a body that cannot be read (pinned here as text, apart from proxy.go's constant).
const wantUnreadable = "apiaight: could not read the request body (it was malformed, cut short or too slow to arrive)"

// A failure to read the request from the client is not "cannot reach APISIX": 400, marked request.
func TestProxyRequestBodyThatCannotBeReadIsABadRequest(t *testing.T) {
	up := newUpstream(t)
	h, logs := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
	for range 5 {
		r := appRequest("PUT", "/apisix/admin/routes/r1", &failingBody{})
		r.ContentLength = -1
		w := serve(h, r)
		assertErrorMsg(t, w, 400, wantUnreadable)
		assertRefusal(t, "unreadable body", w, "request")
		if strings.Contains(w.Body.String(), "reach the APISIX Admin API") || strings.Contains(w.Body.String(), "i/o timeout") {
			t.Errorf("an unreadable request is reported as an unreachable APISIX, or with the read error: %s", w.Body)
		}
	}
	if out := logs.String(); strings.Contains(out, "cannot reach the APISIX Admin API") || !strings.Contains(out, `msg="cannot read the request body" path=/apisix/admin/routes/r1 reason=timeout`) {
		t.Errorf("not logged as an unreadable body with reason=timeout:\n%s", out)
	}
}

// Go's parser quotes the line it refuses: a chunked body ending with the malformed trailer
// "X-API-KEY TOPSECRET" fails with "malformed MIME header line: X-API-KEY TOPSECRET". Neither the
// answer nor the log repeats the parser's text: a fixed sentence, and a fixed reason word in the log.
func TestProxyRequestBodyErrorTextIsNeverRepeated(t *testing.T) {
	head := "PUT /apisix/admin/routes/r1 HTTP/1.1\r\nHost: " + pageHost + "\r\nX-Apiaight-Request: 1\r\nContent-Type: application/json\r\n"
	for _, tc := range []struct {
		label, request, reason string
	}{
		{"a malformed chunked trailer", head + "Transfer-Encoding: chunked\r\n\r\n5\r\n{\"a\":\r\n0\r\nX-API-KEY TOPSECRET\r\n\r\n", "malformed"},
		{"a body shorter than its Content-Length", head + "Content-Length: 50\r\n\r\n{\"uri\":\"/TOPSECRET", "truncated"},
	} {
		up := newUpstream(t)
		h, logs := server(t, testConfig(t, up.URL, map[string]string{"APISIX_ADMIN_KEY": serverKey}))
		srv := httptest.NewServer(h)
		conn, err := net.Dial("tcp", srv.Listener.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(conn, tc.request); err != nil {
			t.Fatal(err)
		}
		_ = conn.(*net.TCPConn).CloseWrite() // the client sends nothing more
		res, err := http.ReadResponse(bufio.NewReader(conn), nil)
		if err != nil {
			t.Fatalf("%s: %v", tc.label, err)
		}
		body, _ := io.ReadAll(res.Body)
		_ = conn.Close()
		srv.Close() // waits for the handler, and so for its log lines
		if res.StatusCode != 400 || res.Header.Get("X-Apiaight-Refusal") != "request" {
			t.Errorf("%s: status %d, X-Apiaight-Refusal %q; want 400, request", tc.label, res.StatusCode, res.Header.Get("X-Apiaight-Refusal"))
		}
		var msg struct {
			ErrorMsg string `json:"error_msg"`
		}
		if err := json.Unmarshal(body, &msg); err != nil || msg.ErrorMsg != wantUnreadable {
			t.Errorf("%s: body %s, want error_msg %q", tc.label, body, wantUnreadable)
		}
		out := logs.String()
		if !strings.Contains(out, `msg="cannot read the request body" path=/apisix/admin/routes/r1 reason=`+tc.reason+"\n") {
			t.Errorf("%s: the log does not say reason=%s:\n%s", tc.label, tc.reason, out)
		}
		for _, leak := range []string{"TOPSECRET", "MIME", "EOF", serverKey} {
			if strings.Contains(string(body), leak) || strings.Contains(out, leak) {
				t.Errorf("%s: %q in the answer or the log:\n%s\n%s", tc.label, leak, body, out)
			}
		}
	}
}

// ErrorHandler reads the body's error while the transport may still be reading the body in another
// goroutine; `go test -race` reports an unguarded field.
func TestInboundBodyErrorIsSafeToReadWhileTheBodyIsRead(t *testing.T) {
	body := &inboundBody{ReadCloser: io.NopCloser(&failingBody{})}
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = io.ReadAll(body)
	}()
	for range 1000 {
		_ = body.failure()
	}
	<-done
	if err := body.failure(); err == nil || !strings.Contains(err.Error(), "i/o timeout") {
		t.Errorf("failure() = %v, want the read error", err)
	}
}

// sshProxyConfig is a config whose SSH_* settings name s (signing in with a password) and the given
// host key, with the Admin API at upstreamURL.
func sshProxyConfig(t *testing.T, s *testSSHServer, hostKey ssh.PublicKey, upstreamURL string) Config {
	t.Helper()
	return testConfig(t, upstreamURL, map[string]string{
		"APISIX_ADMIN_KEY": serverKey,
		"SSH_HOST":         s.Addr,
		"SSH_USER":         "deploy",
		"SSH_PASSWORD":     "pw",
		"SSH_HOST_KEY":     string(ssh.MarshalAuthorizedKey(hostKey)),
	})
}

func TestProxyThroughTheTunnel(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	cfg := sshProxyConfig(t, s, s.HostKey(), up.URL)
	tun, _ := openTunnel(t, cfg.SSH)
	h, _ := serverThrough(t, cfg, tun.DialContext)
	w := serve(h, appRequest("GET", "/apisix/admin/routes", nil))
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != adminRoutes {
		t.Fatalf("status %d, body %q", w.Code, w.Body)
	}
	if got := up.last(t).Header.Get("X-API-KEY"); got != serverKey {
		t.Errorf("the Admin API got X-API-KEY %q, want %q", got, serverKey)
	}
	if n := s.Connections(); n != 1 {
		t.Errorf("%d SSH connections, want 1", n)
	}
}

func TestProxyTunnelFailureIsTheUpstreamRefusal(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	cfg := sshProxyConfig(t, s, newSigner(t).PublicKey(), up.URL)
	tun, _ := openTunnel(t, cfg.SSH)
	h, _ := serverThrough(t, cfg, tun.DialContext)
	w := serve(h, appRequest("GET", "/apisix/admin/routes", nil))
	assertErrorMsg(t, w, 502, "apiaight: cannot reach the APISIX Admin API at "+cfg.AdminURL.Host+": through SSH to deploy@"+s.Addr+
		": the SSH server's host key ("+ssh.FingerprintSHA256(s.HostKey())+") does not match SSH_HOST_KEY: the key changed, or someone is intercepting the connection"+waits)
	if got := w.Header().Get("X-Apiaight-Refusal"); got != "upstream" {
		t.Errorf("X-Apiaight-Refusal = %q, want upstream", got)
	}
	if n := up.count(); n != 0 {
		t.Errorf("the Admin API saw %d requests, want none", n)
	}
}

// The SSH machine lost power, or the network forgot the connection, while an HTTP connection through it
// waits for the next request: that request must not wait for the next of the periodic keepalives.
func TestProxyOnAKeptConnectionWhoseTunnelFellSilent(t *testing.T) {
	up := newUpstream(t)
	for _, method := range []string{"GET", "PUT"} {
		s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
		cfg := sshProxyConfig(t, s, s.HostKey(), up.URL)
		tun, _ := openTunnel(t, cfg.SSH)
		tun.keepaliveTimeout = time.Second // the interval stays 30 s
		h, _ := serverThrough(t, cfg, tun.DialContext)
		if w := serve(h, appRequest("GET", "/apisix/admin/routes", nil)); w.Code != 200 {
			t.Fatalf("%d %s", w.Code, w.Body)
		}
		s.Silence()
		n, start := up.count(), time.Now()
		w := serve(h, appRequest(method, "/apisix/admin/routes/r1", bodyFor(method)))
		if d := time.Since(start); d > 20*time.Second { // ample: a busy machine can lose a few seconds
			t.Errorf("%s was answered after %v, want about 1 s", method, d)
		}
		if method == "GET" { // repeated on a new connection
			if w.Code != 200 || up.count()-n != 1 {
				t.Errorf("GET: %d %s, and reached APISIX %d times; want 200 and once", w.Code, w.Body, up.count()-n)
			}
			continue
		}
		want := "apiaight: the connection to the APISIX Admin API at " + cfg.AdminURL.Host + " broke before APISIX answered: through SSH to deploy@" + s.Addr +
			": the SSH connection was lost: the SSH server did not answer a keepalive within 1 s" + mayHaveChanged
		if got := errorMsg(t, w); w.Code != 502 || got != want {
			t.Errorf("PUT: %d\n got %q\nwant %q", w.Code, got, want)
		}
		if got := up.count() - n; got != 0 {
			t.Errorf("PUT reached APISIX %d times, want never: a write is not sent again", got)
		}
	}
}

// The SSH server is restarted, or the network resets the connection, while a save is on its way.
func TestProxyNamesTheTunnelThatBrokeUnderARequest(t *testing.T) {
	up := newUpstream(t)
	s := startTestSSHServer(t, testSSHOptions{Password: "pw"})
	cfg := sshProxyConfig(t, s, s.HostKey(), up.URL)
	tun, _ := openTunnel(t, cfg.SSH)
	h, _ := serverThrough(t, cfg, tun.DialContext)
	answer := make(chan *httptest.ResponseRecorder)
	go func() { answer <- serve(h, appRequest("PUT", "/apisix/admin/stuck", strings.NewReader("{}"))) }()
	waitFor(t, "the save to reach APISIX", func() bool { return up.count() == 1 })
	s.DropAll()
	got := errorMsg(t, <-answer)
	if want := "apiaight: the connection to the APISIX Admin API at " + cfg.AdminURL.Host + " broke before APISIX answered: through SSH to deploy@" + s.Addr + ": the SSH connection was lost: "; !strings.HasPrefix(got, want) || !strings.HasSuffix(got, mayHaveChanged) {
		t.Errorf("got %q\nwant it to start with %q and to end with %q", got, want, mayHaveChanged)
	}
}
