package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/http/httputil"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var proxyMethods = []string{"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"}

// maxBodyBytes bounds a proxied request body: ample for protos and certificate chains.
const maxBodyBytes = 16 << 20

const tooLarge = "apiaight: the request body is larger than 16 MiB"

// serveAdmin guards the Admin API proxy against requests the app did not make. Another web page
// can make the operator's browser send a "simple" cross-origin request here (no preflight); it
// cannot add a custom header without a preflight, which this server never grants, and a browser
// marks such a request with Origin and Sec-Fetch-Site.
func (h *handler) serveAdmin(w http.ResponseWriter, r *http.Request) {
	if hasDotSegment(r.URL.Path) {
		// nginx would resolve them, and so reach paths outside /apisix/admin (such as /ui).
		notFound(w, true)
		return
	}
	if !slices.Contains(proxyMethods, r.Method) {
		w.Header().Set("Allow", strings.Join(proxyMethods, ", "))
		refuse(w, true, http.StatusMethodNotAllowed, "method", fmt.Sprintf("apiaight: method %s is not allowed", r.Method))
		return
	}
	if msg := crossOrigin(r); msg != "" {
		refuse(w, true, http.StatusForbidden, "origin", msg)
		return
	}
	if r.Header.Get("X-Apiaight-Request") != "1" {
		refuse(w, true, http.StatusForbidden, "header", "apiaight: missing X-Apiaight-Request header")
		return
	}
	if r.ContentLength > maxBodyBytes {
		refuse(w, true, http.StatusRequestEntityTooLarge, "size", tooLarge)
		return
	}
	// A body sent without a length is cut off at the limit; ErrorHandler answers 413 then. inboundBody
	// notes any failure to read it, so ErrorHandler tells the client's side from APISIX's.
	r.Body = &inboundBody{ReadCloser: http.MaxBytesReader(w, r.Body, maxBodyBytes)}
	h.proxy.ServeHTTP(w, r)
}

// inboundBody is the request body as the proxy reads it, remembering the first read error: an upload
// that outlasts the read timeout, a malformed chunk, or more than maxBodyBytes. The transport reads
// it in its own goroutine, possibly while ErrorHandler asks for the error, hence the mutex.
type inboundBody struct {
	io.ReadCloser
	mu  sync.Mutex
	err error
}

func (b *inboundBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if err != nil && err != io.EOF {
		b.mu.Lock()
		if b.err == nil {
			b.err = err
		}
		b.mu.Unlock()
	}
	return n, err
}

// failure is the first error reading the body, or nil.
func (b *inboundBody) failure() error {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.err
}

// unreadableBody is the whole answer to a body that could not be read. Neither it nor the log
// carries the read error's text: Go's parser quotes the line it refuses, and a malformed chunked
// trailer such as "X-API-KEY <key>" would put the key in the answer and the log.
const unreadableBody = "apiaight: could not read the request body (it was malformed, cut short or too slow to arrive)"

// bodyErrorReason is the one word the log says about a body read error.
func bodyErrorReason(err error) string {
	var netErr net.Error
	switch {
	case errors.As(err, &netErr) && netErr.Timeout():
		return "timeout" // the upload outlasted the server's read timeout
	case errors.Is(err, io.ErrUnexpectedEOF), errors.As(err, &netErr):
		return "truncated" // the client closed or reset the connection before the body's end
	default:
		return "malformed" // refused by the parser: a bad chunk size, a malformed trailer
	}
}

func hasDotSegment(p string) bool {
	return slices.ContainsFunc(strings.Split(p, "/"), func(s string) bool { return s == "." || s == ".." })
}

// crossOrigin explains why a request came from another site or origin, or returns "".
func crossOrigin(r *http.Request) string {
	if site := r.Header.Get("Sec-Fetch-Site"); site == "cross-site" || site == "same-site" {
		return fmt.Sprintf("apiaight: refused a request from another site (Sec-Fetch-Site: %s)", site)
	}
	if origin := r.Header.Get("Origin"); origin != "" && !sameOrigin(origin, r.Host) {
		return fmt.Sprintf("apiaight: refused a request from another origin (Origin %s, Host %s). "+
			"A reverse proxy in front of apiaight must pass the Host header through unchanged.", origin, r.Host)
	}
	return ""
}

// sameOrigin reports whether an Origin header names the host and port of the request's Host. The
// scheme is not compared: behind a TLS-terminating proxy the page is https and this server is not.
// A Host without a port matches only an Origin on its scheme's default port.
func sameOrigin(origin, host string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "http" && u.Scheme != "https" || u.Hostname() == "" ||
		u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return false // includes "null", the origin of file:// pages and sandboxed frames
	}
	defaultPort := map[string]string{"http": "80", "https": "443"}[u.Scheme]
	originPort := u.Port()
	if originPort == "" {
		originPort = defaultPort
	}
	name, port := splitHost(host)
	if name == "" || name != strings.ToLower(u.Hostname()) {
		return false
	}
	if port == "" {
		return originPort == defaultPort
	}
	return port == originPort
}

// adminTransport tells an error that came once the whole request was sent, when APISIX may have carried
// it out (unanswered), from one that came before.
type adminTransport struct{ *http.Transport }

func (t adminTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	var sent atomic.Bool
	ctx := httptrace.WithClientTrace(r.Context(), &httptrace.ClientTrace{
		GetConn:      func(string) { sent.Store(false) }, // once more when Go repeats a read on another connection
		WroteRequest: func(info httptrace.WroteRequestInfo) { sent.Store(info.Err == nil) },
	})
	res, err := t.Transport.RoundTrip(r.WithContext(ctx))
	if err != nil && sent.Load() {
		err = unanswered{err}
	}
	return res, err
}

type unanswered struct{ error }

func (e unanswered) Unwrap() error { return e.error }

// newProxy forwards to the Admin API: same method, path, query and body. It never forwards the
// browser's Authorization (Basic auth), cookies or address; with a server key, that key replaces any
// the browser sent. APISIX's CORS headers are dropped: the app and the proxy share an origin.
// A nil dial connects straight; otherwise the connection to the Admin API is made by dial.
func newProxy(cfg Config, dial dialFunc, logger *slog.Logger) http.Handler {
	target := cfg.AdminURL
	transport := http.DefaultTransport.(*http.Transport).Clone()
	// Never through HTTP_PROXY / HTTPS_PROXY: Docker can put them in every container, and the server's
	// key would then go to a forward proxy nobody chose for it (in clear text to an http:// Admin API).
	transport.Proxy = nil
	if dial == nil {
		dial = (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext
	}
	transport.DialContext = dial
	transport.ResponseHeaderTimeout = 60 * time.Second
	// Well before APISIX closes an idle connection, after 60 s (its keepalive_timeout): a save sent in
	// that instant fails, since Go repeats only reads.
	transport.IdleConnTimeout = 30 * time.Second
	return &httputil.ReverseProxy{
		Transport: adminTransport{transport},
		// Its own messages (such as a broken answer from APISIX) hold errors, never header values.
		ErrorLog: slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			out := pr.Out.Header
			out.Del("Authorization")
			out.Del("Cookie")
			// With either of these, Go would send a write again by itself when the connection breaks.
			out.Del("Idempotency-Key")
			out.Del("X-Idempotency-Key")
			out.Del("X-Apiaight-Request")
			maps.DeleteFunc(out, func(name string, _ []string) bool { return holdsAddress(name) })
			if cfg.AdminKey != "" {
				out.Set("X-API-KEY", cfg.AdminKey)
				// APISIX reads ?api_key= before the header (apisix/admin/init.lua, check_token).
				pr.Out.URL.RawQuery = withoutAPIKey(pr.Out.URL.RawQuery)
			}
		},
		ModifyResponse: func(res *http.Response) error {
			for name := range res.Header {
				if strings.HasPrefix(name, "Access-Control-") {
					delete(res.Header, name)
				}
			}
			for name := range securityHeaders {
				res.Header.Del(name) // already set on the response, once
			}
			res.Header.Del(refusalHeader) // only the server's own answers carry it
			if res.Header.Get("Cache-Control") == "" {
				res.Header.Set("Cache-Control", "no-store")
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if body, ok := r.Body.(*inboundBody); ok && body.failure() != nil {
				// The request could not be read from the client: not APISIX's doing. (Set once, it stays.)
				bodyErr := body.failure()
				var tooBig *http.MaxBytesError
				if errors.As(bodyErr, &tooBig) {
					refuse(w, true, http.StatusRequestEntityTooLarge, "size", tooLarge)
					return
				}
				logger.Info("cannot read the request body", "path", r.URL.Path, "reason", bodyErrorReason(bodyErr))
				refuse(w, true, http.StatusBadRequest, "request", unreadableBody)
				return
			}
			var sent unanswered
			wasSent := errors.As(err, &sent)
			// Transport errors name the address, never the request's URL; unwrap one that would.
			var urlErr *url.Error
			if errors.As(err, &urlErr) {
				err = urlErr.Err
			}
			event := "cannot reach the APISIX Admin API"
			message := fmt.Sprintf("%s at %s: %v", event, target.Host, err)
			if wasSent {
				event, message = "no answer from the APISIX Admin API", noAnswer(r.Method, target.Host, err, transport.ResponseHeaderTimeout)
			}
			if !errors.Is(err, context.Canceled) {
				logger.Warn(event, "admin", target.Host, "error", err.Error())
			}
			refuse(w, true, http.StatusBadGateway, "upstream", "apiaight: "+message)
		},
	}
}

// holdsAddress reports whether a proxy in front may put the browser's address in the header name:
// X-Real-IP, CF-Connecting-IPv6, X-Azure-ClientIP, X-Envoy-External-Address, X-Original-Forwarded-For …
// (X-Forwarded-For itself is already gone). On a connection from 127.0.0.1, as through an SSH tunnel,
// APISIX believes the one its real_ip_header names and would check allow_admin against it. The Admin
// API reads no header with such a name.
func holdsAddress(name string) bool {
	name = strings.ToLower(name)
	return slices.ContainsFunc([]string{"ip", "ipv4", "ipv6", "addr", "address", "forwarded-for"}, func(end string) bool {
		return strings.HasSuffix(name, end)
	})
}

// noAnswer is the sentence about a request that was sent and not answered. A write may have been
// carried out all the same, and is never sent again.
func noAnswer(method, host string, err error, limit time.Duration) string {
	message := fmt.Sprintf("the connection to the APISIX Admin API at %s broke before APISIX answered: %v", host, err)
	var timeout net.Error
	if errors.As(err, &timeout) && timeout.Timeout() {
		message = fmt.Sprintf("the APISIX Admin API at %s did not answer within %d s", host, int(limit/time.Second))
	}
	if method == http.MethodGet || method == http.MethodHead || method == http.MethodOptions {
		return message
	}
	return message + "; a change may have been made all the same"
}

// withoutAPIKey drops every api_key argument (any case, as nginx matches $arg_api_key) and keeps
// the rest of the query exactly as sent.
func withoutAPIKey(rawQuery string) string {
	if rawQuery == "" {
		return ""
	}
	var kept []string
	for _, pair := range strings.Split(rawQuery, "&") {
		name, _, _ := strings.Cut(pair, "=")
		if decoded, err := url.QueryUnescape(name); err == nil {
			name = decoded
		}
		if !strings.EqualFold(name, "api_key") {
			kept = append(kept, pair)
		}
	}
	return strings.Join(kept, "&")
}
