package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"net"
	"slices"
	"strconv"
	"strings"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// SSHConfig is the tunnel to the Admin API (the SSH_* variables), checked and parsed at start.
type SSHConfig struct {
	// Addr is the SSH server as host:port: host in lower case, an IPv6 address in brackets.
	Addr, User string
	// Signer is the private key; nil without SSH_KEY_FILE.
	Signer ssh.Signer
	// Password is the account's password; empty without one.
	Password string
	// HostKeys are the accepted keys of the SSH server, Revoked the ones marked @revoked.
	HostKeys, Revoked []ssh.PublicKey
	// HostKeySource is the variable the host keys came from: SSH_HOST_KEY or SSH_HOST_KEY_FILE.
	HostKeySource string
}

// Target is "<user>@<addr>", as the messages name the SSH server.
func (c *SSHConfig) Target() string { return c.User + "@" + c.Addr }

// The ways to sign in, as the messages name them.
const (
	byKey      = "public key"
	byPassword = "password"
)

// Methods lists the configured ways to sign in, in the order they are tried.
func (c *SSHConfig) Methods() []string {
	var methods []string
	if c.Signer != nil {
		methods = append(methods, byKey)
	}
	if c.Password != "" {
		methods = append(methods, byPassword)
	}
	return methods
}

// sshVariables is every SSH_* variable, in the order the first one set without SSH_HOST is named.
var sshVariables = []string{"SSH_USER", "SSH_PASSWORD", "SSH_PASSWORD_FILE", "SSH_KEY_FILE",
	"SSH_KEY_PASSPHRASE", "SSH_KEY_PASSPHRASE_FILE", "SSH_HOST_KEY", "SSH_HOST_KEY_FILE"}

// loadSSH returns nil, nil when no SSH_* variable is set. No error repeats a password, a
// passphrase, a key file's contents or the path in a *_FILE variable.
func loadSSH(getenv func(string) string) (*SSHConfig, error) {
	host := getenv("SSH_HOST")
	if host == "" {
		for _, name := range sshVariables {
			if getenv(name) != "" {
				return nil, fmt.Errorf("%s is set, but SSH_HOST is not: set SSH_HOST to the SSH server (host or host:port) to use a tunnel, or remove the SSH_ variables", name)
			}
		}
		return nil, nil
	}
	var cfg SSHConfig
	if err := parseSSHHost(host, &cfg.Addr); err != nil {
		return nil, err
	}
	cfg.User = getenv("SSH_USER")
	switch {
	case cfg.User == "":
		return nil, errors.New("SSH_USER is required with SSH_HOST: the account apiaight signs in as")
	case strings.ContainsFunc(cfg.User, isSpaceOrControl):
		return nil, errors.New("SSH_USER: a user name cannot contain spaces or control characters")
	}
	var err error
	if cfg.Password, err = secret(getenv, "SSH_PASSWORD"); err != nil {
		return nil, err
	}
	passphrase, err := secret(getenv, "SSH_KEY_PASSPHRASE")
	if err != nil {
		return nil, err
	}
	passphraseSource := "SSH_KEY_PASSPHRASE"
	if getenv("SSH_KEY_PASSPHRASE_FILE") != "" {
		passphraseSource = "SSH_KEY_PASSPHRASE_FILE"
	}
	keyFile := getenv("SSH_KEY_FILE")
	switch {
	case keyFile == "" && cfg.Password == "":
		return nil, errors.New("SSH_HOST needs a way to sign in: SSH_KEY_FILE (a private key file mounted into the container), SSH_PASSWORD (or SSH_PASSWORD_FILE), or both")
	case keyFile == "" && passphrase != "":
		return nil, fmt.Errorf("%s is set, but SSH_KEY_FILE is not", passphraseSource)
	}
	if keyFile != "" {
		if cfg.Signer, err = loadSigner(keyFile, passphrase, passphraseSource); err != nil {
			return nil, err
		}
	}
	text, source, err := hostKeyText(getenv)
	if err != nil {
		return nil, err
	}
	cfg.HostKeySource = source
	if cfg.HostKeys, cfg.Revoked, err = parseHostKeys(text, cfg.Addr, source); err != nil {
		return nil, err
	}
	return &cfg, nil
}

// parseSSHHost reads host or host:port (an IPv6 address bare or in brackets) into addr.
func parseSSHHost(raw string, addr *string) error {
	if strings.Contains(raw, "@") {
		return errors.New("SSH_HOST: give the host only, such as ssh.example.com or ssh.example.com:2222; the user goes in SSH_USER")
	}
	bad := fmt.Errorf("SSH_HOST %q: want host or host:port with a port from 1 to 65535, such as ssh.example.com or 203.0.113.5:2222", raw)
	host, port := raw, "22"
	switch {
	case strings.HasPrefix(raw, "["):
		end := strings.Index(raw, "]")
		if end < 0 {
			return bad
		}
		host = raw[1:end]
		if rest := raw[end+1:]; rest != "" {
			if !strings.HasPrefix(rest, ":") {
				return bad
			}
			port = rest[1:]
		}
		if net.ParseIP(host) == nil || !strings.Contains(host, ":") {
			return bad
		}
	case strings.Count(raw, ":") == 1:
		host, port, _ = strings.Cut(raw, ":")
	case strings.Count(raw, ":") > 1:
		if ip := net.ParseIP(raw); ip == nil {
			return bad
		}
	}
	if n, err := strconv.Atoi(port); err != nil || n < 1 || n > 65535 || port != strconv.Itoa(n) {
		return bad
	}
	if host == "" || (!strings.Contains(host, ":") && !isHostName(strings.ToLower(host))) {
		return bad
	}
	*addr = net.JoinHostPort(strings.ToLower(host), port)
	return nil
}

func loadSigner(file, passphrase, passphraseSource string) (ssh.Signer, error) {
	const hint = "it takes the absolute path to the private key file mounted into the container, such as /run/secrets/ssh_key"
	data, err := readSettingFile("SSH_KEY_FILE", file, hint)
	if err != nil {
		return nil, err
	}
	data = []byte(strings.ReplaceAll(string(data), "\r\n", "\n"))
	signer, err := ssh.ParsePrivateKey(data)
	block, _ := pem.Decode(data)
	var missing *ssh.PassphraseMissingError
	switch {
	case err == nil && passphrase != "":
		return nil, fmt.Errorf("%s: the key in SSH_KEY_FILE has no passphrase; remove %[1]s", passphraseSource)
	case err == nil:
		return signer, nil
	case block != nil && block.Type == "ENCRYPTED PRIVATE KEY":
		return nil, errors.New("SSH_KEY_FILE: apiaight cannot read a PKCS#8 key with a passphrase; ssh-keygen -p -f <key file> saves it in OpenSSH's form (on Linux if it is an ed25519 key: macOS's own ssh-keygen cannot read that)")
	case !errors.As(err, &missing):
		return nil, errors.New("SSH_KEY_FILE: the file is not a private key apiaight can read (OpenSSH, PEM or PKCS#8; a .pub file holds only the public half)")
	case passphrase == "":
		return nil, errors.New("SSH_KEY_FILE: the key is protected by a passphrase: set SSH_KEY_PASSPHRASE (or SSH_KEY_PASSPHRASE_FILE)")
	}
	signer, err = ssh.ParsePrivateKeyWithPassphrase(data, []byte(passphrase))
	switch {
	case err == nil:
		return signer, nil
	case strings.Contains(err.Error(), "unknown cipher"): // x/crypto has no type for it
		return nil, errors.New("SSH_KEY_FILE: the key is encrypted with a cipher apiaight does not know; ssh-keygen -p -f <key file> saves it with the default one")
	}
	return nil, fmt.Errorf("%s: it does not decrypt the key in SSH_KEY_FILE", passphraseSource)
}

// hostKeyText returns the host key lines and the variable they came from; the file wins.
func hostKeyText(getenv func(string) string) (text []byte, source string, err error) {
	if file := getenv("SSH_HOST_KEY_FILE"); file != "" {
		const hint = "it takes the absolute path to a file that holds the host key lines, such as /run/secrets/ssh_host_key"
		text, err = readSettingFile("SSH_HOST_KEY_FILE", file, hint)
		return text, "SSH_HOST_KEY_FILE", err
	}
	if text := getenv("SSH_HOST_KEY"); strings.TrimSpace(text) != "" {
		return []byte(text), "SSH_HOST_KEY", nil
	}
	return nil, "", errors.New(`SSH_HOST_KEY (or SSH_HOST_KEY_FILE) is required with SSH_HOST: the SSH server's public host key, so that apiaight knows it reached that machine and not another; see "Through an SSH tunnel" in the README for how to get it`)
}

// parseHostKeys reads ssh-keyscan lines (with or without the host field) or a known_hosts file and
// returns the keys that count for addr, and those among them marked @revoked. A bare key counts
// for any host. Line numbers in errors count every line of text, from 1.
func parseHostKeys(text []byte, addr, source string) (accepted, revoked []ssh.PublicKey, err error) {
	norm := knownhosts.Normalize(addr)
	seen := false
	for i, line := range strings.Split(string(text), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fail := func(format string, args ...any) error {
			return fmt.Errorf("%s line %d: "+format, append([]any{source, i + 1}, args...)...)
		}
		fields := strings.Fields(line)
		isRevoked := false
		if strings.HasPrefix(fields[0], "@") {
			switch fields[0] {
			case "@revoked":
				isRevoked = true
			case "@cert-authority":
				return nil, nil, fail("@cert-authority lines are not supported; give the SSH server's own host key")
			default:
				return nil, nil, fail("not a host key line, such as ssh-keyscan prints (ssh-ed25519 AAAA… or <host> ssh-ed25519 AAAA…)")
			}
			fields = fields[1:]
		}
		notAKey := fail("not a host key line, such as ssh-keyscan prints (ssh-ed25519 AAAA… or <host> ssh-ed25519 AAAA…)")
		if len(fields) == 0 {
			return nil, nil, notAKey
		}
		rest := strings.Join(fields, " ")
		var key ssh.PublicKey
		matches := true
		// A bare key parses as an authorized_keys line with no options; a first field that is
		// not a key type (ssh-gw.example.com, ecdsa-box, ...) is read there as options, so such a
		// line is a known_hosts line and its first field a host.
		if k, _, options, _, perr := ssh.ParseAuthorizedKey([]byte(rest)); perr == nil && len(options) == 0 {
			key = k
		} else {
			var hosts []string
			if _, hosts, key, _, _, err = ssh.ParseKnownHosts([]byte(rest)); err != nil {
				return nil, nil, notAKey
			}
			matches = false
			for _, entry := range hosts {
				if !strings.HasPrefix(entry, "|1|") && strings.ContainsAny(entry, "*?") || strings.HasPrefix(entry, "!") {
					return nil, nil, fail("host patterns (*, ?, !) are not supported; give the key alone, or with the host's own name")
				}
				if hostEntryMatches(entry, norm) {
					matches = true
				}
			}
		}
		if !matches {
			continue
		}
		seen = true
		if isRevoked {
			revoked = append(revoked, key)
		} else {
			accepted = append(accepted, key)
		}
	}
	// A key that is listed and also revoked is revoked.
	accepted = slices.DeleteFunc(accepted, func(k ssh.PublicKey) bool {
		return slices.ContainsFunc(revoked, func(r ssh.PublicKey) bool { return bytes.Equal(k.Marshal(), r.Marshal()) })
	})
	switch {
	case !seen:
		return nil, nil, fmt.Errorf("%s: no line holds a key for %s (the lines name other hosts)", source, norm)
	case len(accepted) == 0:
		return nil, nil, fmt.Errorf("%s: every key for %s is marked @revoked", source, norm)
	}
	return accepted, revoked, nil
}

// hostEntryMatches compares one comma-separated entry of a hosts field with the normalized host:
// plainly, or for |1|salt|hash by the HMAC-SHA1 of the host under the salt.
func hostEntryMatches(entry, norm string) bool {
	if parts := strings.Split(entry, "|"); len(parts) == 4 && parts[0] == "" && parts[1] == "1" {
		salt, err1 := base64.StdEncoding.DecodeString(parts[2])
		sum, err2 := base64.StdEncoding.DecodeString(parts[3])
		if err1 != nil || err2 != nil {
			return false
		}
		mac := hmac.New(sha1.New, salt)
		mac.Write([]byte(norm))
		return hmac.Equal(mac.Sum(nil), sum)
	}
	return strings.EqualFold(knownhosts.Normalize(entry), norm)
}
