package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// newKey makes an ed25519 key pair: the private half as PEM (encrypted when passphrase is not
// empty) and the public half as an authorized_keys line without a trailing newline.
func newKey(t *testing.T, passphrase string) (privatePEM []byte, publicLine string) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	var block *pem.Block
	if passphrase == "" {
		block, err = ssh.MarshalPrivateKey(priv, "")
	} else {
		block, err = ssh.MarshalPrivateKeyWithPassphrase(priv, "", []byte(passphrase))
	}
	if err != nil {
		t.Fatal(err)
	}
	sshPub, err := ssh.NewPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	return pem.EncodeToMemory(block), strings.TrimSpace(string(ssh.MarshalAuthorizedKey(sshPub)))
}

func newPublicKey(t *testing.T) (ssh.PublicKey, string) {
	t.Helper()
	_, line := newKey(t, "")
	key, _, _, _, err := ssh.ParseAuthorizedKey([]byte(line))
	if err != nil {
		t.Fatal(err)
	}
	return key, line
}

// sshVars is a valid base set of settings (a password and one bare host key), with overrides
// applied; an override of "" removes the variable.
func sshVars(t *testing.T, overrides map[string]string) map[string]string {
	t.Helper()
	_, hostKey := newKey(t, "")
	vars := map[string]string{
		"APISIX_ADMIN_URL": adminURL,
		"SSH_HOST":         "ssh.example.com",
		"SSH_USER":         "deploy",
		"SSH_PASSWORD":     "pw",
		"SSH_HOST_KEY":     hostKey,
	}
	for k, v := range overrides {
		if v == "" {
			delete(vars, k)
		} else {
			vars[k] = v
		}
	}
	return vars
}

func writeKeyFile(t *testing.T, content []byte) string {
	t.Helper()
	return writeFile(t, string(content))
}

func TestNoSSHVariablesMeansNoTunnel(t *testing.T) {
	cfg := mustLoad(t, map[string]string{"APISIX_ADMIN_URL": adminURL})
	if cfg.SSH != nil {
		t.Errorf("SSH = %+v, want nil", cfg.SSH)
	}
}

func TestSSHHostForms(t *testing.T) {
	for host, want := range map[string]string{
		"ssh.example.com":       "ssh.example.com:22",
		"SSH.Example.com:2222":  "ssh.example.com:2222",
		"203.0.113.5":           "203.0.113.5:22",
		"2001:db8::1":           "[2001:db8::1]:22",
		"[2001:db8::1]:2222":    "[2001:db8::1]:2222",
		"[2001:db8::1]":         "[2001:db8::1]:22",
		"ssh.example.com:65535": "ssh.example.com:65535",
	} {
		cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST": host}))
		if cfg.SSH.Addr != want {
			t.Errorf("SSH_HOST %q: Addr = %q, want %q", host, cfg.SSH.Addr, want)
		}
	}
	cfg := mustLoad(t, sshVars(t, nil))
	if got := cfg.SSH.Target(); got != "deploy@ssh.example.com:22" {
		t.Errorf("Target() = %q", got)
	}
}

func TestSSHSettingErrors(t *testing.T) {
	keyPEM, _ := newKey(t, "")
	encPEM, _ := newKey(t, "right")
	_, pubLine := newKey(t, "")
	keyFile := writeKeyFile(t, keyPEM)
	encFile := writeKeyFile(t, encPEM)
	pubFile := writeFile(t, pubLine+"\n")
	_, k1 := newPublicKey(t)
	_, k2 := newPublicKey(t)

	const noHostPrefix = ", but SSH_HOST is not: set SSH_HOST to the SSH server (host or host:port) to use a tunnel, or remove the SSH_ variables"
	const badHost = `: want host or host:port with a port from 1 to 65535, such as ssh.example.com or 203.0.113.5:2222`
	cases := []struct {
		name      string
		overrides map[string]string
		want      string
	}{
		{"S1 user", map[string]string{"SSH_HOST": "", "SSH_USER": "deploy", "SSH_PASSWORD": "", "SSH_HOST_KEY": ""},
			"SSH_USER is set" + noHostPrefix},
		{"S1 host key file", map[string]string{"SSH_HOST": "", "SSH_USER": "", "SSH_PASSWORD": "", "SSH_HOST_KEY": "", "SSH_HOST_KEY_FILE": "/x"},
			"SSH_HOST_KEY_FILE is set" + noHostPrefix},
		{"S2", map[string]string{"SSH_HOST": "deploy@host"},
			"SSH_HOST: give the host only, such as ssh.example.com or ssh.example.com:2222; the user goes in SSH_USER"},
		{"S3 port 0", map[string]string{"SSH_HOST": "host:0"}, `SSH_HOST "host:0"` + badHost},
		{"S3 port x", map[string]string{"SSH_HOST": "host:x"}, `SSH_HOST "host:x"` + badHost},
		{"S3 space", map[string]string{"SSH_HOST": "a b"}, `SSH_HOST "a b"` + badHost},
		{"S4", map[string]string{"SSH_USER": ""},
			"SSH_USER is required with SSH_HOST: the account apiaight signs in as"},
		{"S5", map[string]string{"SSH_USER": "de ploy"},
			"SSH_USER: a user name cannot contain spaces or control characters"},
		{"S6", map[string]string{"SSH_PASSWORD": ""},
			"SSH_HOST needs a way to sign in: SSH_KEY_FILE (a private key file mounted into the container), SSH_PASSWORD (or SSH_PASSWORD_FILE), or both"},
		{"S8", map[string]string{"SSH_KEY_FILE": pubFile},
			"SSH_KEY_FILE: the file is not a private key apiaight can read (OpenSSH, PEM or PKCS#8; a .pub file holds only the public half)"},
		{"S9", map[string]string{"SSH_KEY_FILE": encFile},
			"SSH_KEY_FILE: the key is protected by a passphrase: set SSH_KEY_PASSPHRASE (or SSH_KEY_PASSPHRASE_FILE)"},
		{"S10 env", map[string]string{"SSH_KEY_FILE": encFile, "SSH_KEY_PASSPHRASE": "wrong"},
			"SSH_KEY_PASSPHRASE: it does not decrypt the key in SSH_KEY_FILE"},
		{"S10 file", map[string]string{"SSH_KEY_FILE": encFile, "SSH_KEY_PASSPHRASE_FILE": writeFile(t, "wrong\n")},
			"SSH_KEY_PASSPHRASE_FILE: it does not decrypt the key in SSH_KEY_FILE"},
		{"S11 env", map[string]string{"SSH_KEY_FILE": keyFile, "SSH_KEY_PASSPHRASE": "pp"},
			"SSH_KEY_PASSPHRASE: the key in SSH_KEY_FILE has no passphrase; remove SSH_KEY_PASSPHRASE"},
		{"S11 file", map[string]string{"SSH_KEY_FILE": keyFile, "SSH_KEY_PASSPHRASE_FILE": writeFile(t, "pp")},
			"SSH_KEY_PASSPHRASE_FILE: the key in SSH_KEY_FILE has no passphrase; remove SSH_KEY_PASSPHRASE_FILE"},
		{"S12 env", map[string]string{"SSH_KEY_PASSPHRASE": "pp"},
			"SSH_KEY_PASSPHRASE is set, but SSH_KEY_FILE is not"},
		{"S12 file", map[string]string{"SSH_KEY_PASSPHRASE_FILE": writeFile(t, "pp")},
			"SSH_KEY_PASSPHRASE_FILE is set, but SSH_KEY_FILE is not"},
		{"S13", map[string]string{"SSH_HOST_KEY": ""},
			`SSH_HOST_KEY (or SSH_HOST_KEY_FILE) is required with SSH_HOST: the SSH server's public host key, so that apiaight knows it reached that machine and not another; see "Through an SSH tunnel" in the README for how to get it`},
		{"S14 env line 2", map[string]string{"SSH_HOST_KEY": k1 + "\nthis is not a key\n"},
			"SSH_HOST_KEY line 2: not a host key line, such as ssh-keyscan prints (ssh-ed25519 AAAA… or <host> ssh-ed25519 AAAA…)"},
		{"S14 file line 3", map[string]string{"SSH_HOST_KEY": "", "SSH_HOST_KEY_FILE": writeFile(t, "# c\n\nssh-ed25519 !!!\n")},
			"SSH_HOST_KEY_FILE line 3: not a host key line, such as ssh-keyscan prints (ssh-ed25519 AAAA… or <host> ssh-ed25519 AAAA…)"},
		{"S15", map[string]string{"SSH_HOST_KEY": "*.example.com " + k1},
			"SSH_HOST_KEY line 1: host patterns (*, ?, !) are not supported; give the key alone, or with the host's own name"},
		{"S15 negation", map[string]string{"SSH_HOST_KEY": k2 + "\nssh.example.com,!other " + k1},
			"SSH_HOST_KEY line 2: host patterns (*, ?, !) are not supported; give the key alone, or with the host's own name"},
		{"S16", map[string]string{"SSH_HOST_KEY": "@cert-authority ssh.example.com " + k1},
			"SSH_HOST_KEY line 1: @cert-authority lines are not supported; give the SSH server's own host key"},
		{"S17", map[string]string{"SSH_HOST": "ssh.example.com:2222", "SSH_HOST_KEY": "ssh.example.com " + k1},
			"SSH_HOST_KEY: no line holds a key for [ssh.example.com]:2222 (the lines name other hosts)"},
		{"S18", map[string]string{"SSH_HOST_KEY": "@revoked ssh.example.com " + k1},
			"SSH_HOST_KEY: every key for ssh.example.com is marked @revoked"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := loadErr(t, sshVars(t, tc.overrides)); got != tc.want {
				t.Errorf("error:\n got %q\nwant %q", got, tc.want)
			}
		})
	}
}

func TestSSHKeyFileErrorsNameNoSecrets(t *testing.T) {
	keyPEM, _ := newKey(t, "s3cret-pass")
	body := ""
	for _, line := range strings.Split(string(keyPEM), "\n") {
		if line != "" && !strings.HasPrefix(line, "-----") {
			body = line
			break
		}
	}
	dir := t.TempDir()
	unreadable := filepath.Join(dir, "locked")
	if err := os.WriteFile(unreadable, keyPEM, 0o000); err != nil {
		t.Fatal(err)
	}
	const hint = "it takes the absolute path to the private key file mounted into the container, such as /run/secrets/ssh_key"
	cases := map[string]struct{ file, want string }{
		"relative":   {"keys/id_ed25519", "SSH_KEY_FILE: " + hint},
		"missing":    {filepath.Join(dir, "absent"), "SSH_KEY_FILE: the file it names does not exist; " + hint},
		"unreadable": {unreadable, fmt.Sprintf("SSH_KEY_FILE: the file it names cannot be read as UID %d: permission denied", os.Getuid())},
		"empty":      {writeFile(t, ""), "SSH_KEY_FILE: the file it names is empty"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if name == "unreadable" && os.Getuid() == 0 {
				t.Skip("root reads any file")
			}
			msg := loadErr(t, sshVars(t, map[string]string{
				"SSH_KEY_FILE": tc.file, "SSH_KEY_PASSPHRASE": "s3cret-pass", "SSH_PASSWORD": "hunter2-pw",
			}))
			if msg != tc.want {
				t.Errorf("error:\n got %q\nwant %q", msg, tc.want)
			}
			for _, secret := range []string{"s3cret-pass", "hunter2-pw", body, dir} {
				if strings.Contains(msg, secret) {
					t.Errorf("error %q repeats %q", msg, secret)
				}
			}
		})
	}
}

func TestKeyAndPasswordTogether(t *testing.T) {
	keyPEM, _ := newKey(t, "")
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_KEY_FILE": writeKeyFile(t, keyPEM)}))
	if cfg.SSH.Signer == nil || cfg.SSH.Password != "pw" {
		t.Fatalf("Signer = %v, Password = %q", cfg.SSH.Signer, cfg.SSH.Password)
	}
	if got := cfg.SSH.Methods(); !slices.Equal(got, []string{"public key", "password"}) {
		t.Errorf("Methods() = %v", got)
	}
	only := mustLoad(t, sshVars(t, nil))
	if only.SSH.Signer != nil || !slices.Equal(only.SSH.Methods(), []string{"password"}) {
		t.Errorf("password only: Signer = %v, Methods() = %v", only.SSH.Signer, only.SSH.Methods())
	}
	keyOnly := mustLoad(t, sshVars(t, map[string]string{"SSH_PASSWORD": "", "SSH_KEY_FILE": writeKeyFile(t, keyPEM)}))
	if !slices.Equal(keyOnly.SSH.Methods(), []string{"public key"}) {
		t.Errorf("key only: Methods() = %v", keyOnly.SSH.Methods())
	}
}

func TestEncryptedKeyWithItsPassphraseLoads(t *testing.T) {
	keyPEM, _ := newKey(t, "right")
	for _, vars := range []map[string]string{
		{"SSH_KEY_PASSPHRASE": "right"},
		{"SSH_KEY_PASSPHRASE_FILE": writeFile(t, "right\n")},
	} {
		vars["SSH_KEY_FILE"] = writeKeyFile(t, keyPEM)
		vars["SSH_PASSWORD"] = ""
		if cfg := mustLoad(t, sshVars(t, vars)); cfg.SSH.Signer == nil {
			t.Errorf("%v: no Signer", vars)
		}
	}
}

// x/crypto reads neither form, whatever the passphrase: openssl's PKCS#8 with one, and OpenSSH's own
// with a cipher other than ssh-keygen's default (ssh-keygen -Z aes256-gcm@openssh.com).
func TestKeyEncryptedInAFormThatCannotBeRead(t *testing.T) {
	pkcs8 := pem.EncodeToMemory(&pem.Block{Type: "ENCRYPTED PRIVATE KEY", Bytes: []byte("any")})
	const pkcs8Want = "SSH_KEY_FILE: apiaight cannot read a PKCS#8 key with a passphrase; ssh-keygen -p -f <key file> saves it in OpenSSH's form (on Linux if it is an ed25519 key: macOS's own ssh-keygen cannot read that)"
	openSSH, _ := newKey(t, "right")
	block, _ := pem.Decode(openSSH)
	block.Bytes = bytes.Replace(block.Bytes, []byte("aes256-ctr"), []byte("aes256-gcm"), 1)
	otherCipher := pem.EncodeToMemory(block)
	for name, tc := range map[string]struct {
		key              []byte
		passphrase, want string
	}{
		"PKCS#8":                    {pkcs8, "right", pkcs8Want},
		"PKCS#8, no passphrase set": {pkcs8, "", pkcs8Want},
		"another cipher":            {otherCipher, "right", "SSH_KEY_FILE: the key is encrypted with a cipher apiaight does not know; ssh-keygen -p -f <key file> saves it with the default one"},
	} {
		if msg := loadErr(t, sshVars(t, map[string]string{"SSH_KEY_FILE": writeKeyFile(t, tc.key), "SSH_KEY_PASSPHRASE": tc.passphrase})); msg != tc.want {
			t.Errorf("%s:\n got %q\nwant %q", name, msg, tc.want)
		}
	}
}

func TestKeyFileWithCRLFLoads(t *testing.T) {
	keyPEM, _ := newKey(t, "")
	crlf := strings.ReplaceAll(string(keyPEM), "\n", "\r\n") + "\r\n"
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_KEY_FILE": writeFile(t, crlf)}))
	if cfg.SSH.Signer == nil {
		t.Error("no Signer")
	}
}

func fingerprints(keys []ssh.PublicKey) []string {
	var out []string
	for _, k := range keys {
		out = append(out, ssh.FingerprintSHA256(k))
	}
	return out
}

func TestHostKeyLineForms(t *testing.T) {
	k1, l1 := newPublicKey(t)
	k2, l2 := newPublicKey(t)
	k3, l3 := newPublicKey(t)
	text := fmt.Sprintf("# scanned today\n\n%s my comment\nssh.example.com %s\r\n   \nssh.example.com %s\n", l1, l2, l3)
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST_KEY": text}))
	want := fingerprints([]ssh.PublicKey{k1, k2, k3})
	if got := fingerprints(cfg.SSH.HostKeys); !slices.Equal(got, want) {
		t.Errorf("HostKeys = %v, want %v", got, want)
	}
	if cfg.SSH.HostKeySource != "SSH_HOST_KEY" || len(cfg.SSH.Revoked) != 0 {
		t.Errorf("source = %q, revoked = %v", cfg.SSH.HostKeySource, cfg.SSH.Revoked)
	}
}

func TestHostKeysMatchOnlyTheTargetHost(t *testing.T) {
	k1, l1 := newPublicKey(t)
	_, l2 := newPublicKey(t)
	k3, l3 := newPublicKey(t)
	k4, l4 := newPublicKey(t)
	_, l5 := newPublicKey(t)
	_ = k1
	text := strings.Join([]string{
		"other.example.com " + l1,
		"ssh.example.com " + l2,
		"[ssh.example.com]:2222 " + l3,
		knownhosts.HashHostname("[ssh.example.com]:2222") + " " + l4,
		knownhosts.HashHostname("other.example.com") + " " + l5,
	}, "\n")
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST": "ssh.example.com:2222", "SSH_HOST_KEY": text}))
	want := fingerprints([]ssh.PublicKey{k3, k4})
	if got := fingerprints(cfg.SSH.HostKeys); !slices.Equal(got, want) {
		t.Errorf("HostKeys = %v, want %v", got, want)
	}
}

func TestRevokedHostKeys(t *testing.T) {
	k1, l1 := newPublicKey(t)
	k2, l2 := newPublicKey(t)
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST_KEY": "@revoked ssh.example.com " + l1 + "\nssh.example.com " + l2}))
	if got := fingerprints(cfg.SSH.HostKeys); !slices.Equal(got, fingerprints([]ssh.PublicKey{k2})) {
		t.Errorf("HostKeys = %v", got)
	}
	if got := fingerprints(cfg.SSH.Revoked); !slices.Equal(got, fingerprints([]ssh.PublicKey{k1})) {
		t.Errorf("Revoked = %v", got)
	}
}

func TestSSHHostKeyFromFile(t *testing.T) {
	k, line := newPublicKey(t)
	file := writeFile(t, "ssh.example.com "+line+"\n")
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST_KEY": "", "SSH_HOST_KEY_FILE": file}))
	if cfg.SSH.HostKeySource != "SSH_HOST_KEY_FILE" || !slices.Equal(fingerprints(cfg.SSH.HostKeys), fingerprints([]ssh.PublicKey{k})) {
		t.Errorf("source = %q, keys = %v", cfg.SSH.HostKeySource, fingerprints(cfg.SSH.HostKeys))
	}
	// The file wins over the variable.
	_, other := newPublicKey(t)
	cfg = mustLoad(t, sshVars(t, map[string]string{"SSH_HOST_KEY": other, "SSH_HOST_KEY_FILE": file}))
	if !slices.Equal(fingerprints(cfg.SSH.HostKeys), fingerprints([]ssh.PublicKey{k})) {
		t.Error("SSH_HOST_KEY_FILE did not win")
	}

	const hint = "it takes the absolute path to a file that holds the host key lines, such as /run/secrets/ssh_host_key"
	locked := filepath.Join(t.TempDir(), "locked")
	if err := os.WriteFile(locked, []byte(line), 0o000); err != nil {
		t.Fatal(err)
	}
	cases := map[string]struct{ file, want string }{
		"relative":   {"hostkey.pub", "SSH_HOST_KEY_FILE: " + hint},
		"missing":    {filepath.Join(t.TempDir(), "absent"), "SSH_HOST_KEY_FILE: the file it names does not exist; " + hint},
		"empty":      {writeFile(t, ""), "SSH_HOST_KEY_FILE: the file it names is empty"},
		"unreadable": {locked, fmt.Sprintf("SSH_HOST_KEY_FILE: the file it names cannot be read as UID %d: permission denied", os.Getuid())},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			if name == "unreadable" && os.Getuid() == 0 {
				t.Skip("root reads any file")
			}
			got := loadErr(t, sshVars(t, map[string]string{"SSH_HOST_KEY": "", "SSH_HOST_KEY_FILE": tc.file}))
			if got != tc.want {
				t.Errorf("error:\n got %q\nwant %q", got, tc.want)
			}
		})
	}
}

// A known_hosts file holds lines for every machine its owner ever reached.
func TestHostKeyLinesForOtherHostsAreSkippedWhateverTheyHold(t *testing.T) {
	_, k := newPublicKey(t)
	mine, mineLine := newPublicKey(t)
	for _, line := range []string{
		"old.example.com ssh-dss AAAAB3NzaC1kc3M=",                 // a type that x/crypto does not read
		"old.example.com,192.0.2.7 1024 35 1234567890123 root@old", // SSH 1
		"old.example.com ssh-ed25519 AAAAC3Nza",                    // cut off
		"old.example.com ssh-ed25519",
		knownhosts.HashHostname("old.example.com") + " ssh-dss AAAAB3NzaC1kc3M=",
		"@revoked old.example.com ssh-dss AAAAB3NzaC1kc3M=",
		"@cert-authority *.corp.example " + k,
		"@cert-authority old.example.com ssh-dss AAAAB3NzaC1kc3M=",
		"@of-a-later-ssh old.example.com " + k,
		"*.corp.example " + k,
		"ssh?.example.com " + k,
		"*.example.com,!ssh.example.com " + k,
		"[*.example.com]:2222 " + k,
	} {
		cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST_KEY": line + "\nssh.example.com " + mineLine}))
		if got := fingerprints(cfg.SSH.HostKeys); !slices.Equal(got, fingerprints([]ssh.PublicKey{mine})) || len(cfg.SSH.Revoked) != 0 {
			t.Errorf("%q: HostKeys = %v, Revoked = %v, want only mine", line, got, fingerprints(cfg.SSH.Revoked))
		}
		got := loadErr(t, sshVars(t, map[string]string{"SSH_HOST_KEY": line}))
		if want := "SSH_HOST_KEY: no line holds a key for ssh.example.com (the lines name other hosts)"; got != want {
			t.Errorf("%q alone: error %q, want %q", line, got, want)
		}
	}
}

// A line for SSH_HOST itself that cannot be used may be the one that matters, such as a revoked key.
func TestHostKeyLinesForTheHostItselfMustBeUsable(t *testing.T) {
	_, k := newPublicKey(t)
	const (
		notAKey   = "not a host key line, such as ssh-keyscan prints (ssh-ed25519 AAAA… or <host> ssh-ed25519 AAAA…)"
		pattern   = "host patterns (*, ?, !) are not supported; give the key alone, or with the host's own name"
		authority = "@cert-authority lines are not supported; give the SSH server's own host key"
	)
	for _, tc := range []struct{ host, line, want string }{
		{"ssh.example.com", "ssh.example.com ssh-dss AAAAB3NzaC1kc3M=", notAKey},
		{"ssh.example.com", "old.example.com,SSH.Example.com ssh-dss AAAAB3NzaC1kc3M=", notAKey},
		{"ssh.example.com", "[ssh.example.com]:22 ssh-dss AAAAB3NzaC1kc3M=", notAKey},
		{"ssh.example.com", knownhosts.HashHostname("ssh.example.com") + " ssh-dss AAAAB3NzaC1kc3M=", notAKey},
		{"ssh.example.com", "@revoked ssh.example.com ssh-dss AAAAB3NzaC1kc3M=", notAKey},
		{"ssh.example.com", "@of-a-later-ssh ssh.example.com " + k, notAKey},
		{"ssh.example.com", "ssh-dss AAAAB3NzaC1kc3M= root@old-box", notAKey}, // names no host: for any
		{"ssh.example.com", "* " + k, pattern},
		{"ssh.example.com", "s?h.EXAMPLE.com " + k, pattern},
		{"ssh.example.com", "*,!old.example.com " + k, pattern},
		{"ssh.example.com:2222", "[*.example.com]:2222 " + k, pattern},
		{"ssh.example.com", "@cert-authority *.example.com " + k, authority},
		{"ssh.example.com", "@cert-authority " + k, authority},
	} {
		got := loadErr(t, sshVars(t, map[string]string{"SSH_HOST": tc.host, "SSH_HOST_KEY": k + "\n" + tc.line}))
		if want := "SSH_HOST_KEY line 2: " + tc.want; got != want {
			t.Errorf("%q:\n got %q\nwant %q", tc.line, got, want)
		}
	}
}

func TestHostFieldThatLooksLikeAKeyTypeIsAHost(t *testing.T) {
	_, k := newPublicKey(t)
	for _, line := range []string{"ssh-gw.example.com " + k, "sk-box " + k, "ssh-*.example.com " + k, "sk-host,!x " + k} {
		got := loadErr(t, sshVars(t, map[string]string{"SSH_HOST": "prod.example.com", "SSH_HOST_KEY": line}))
		if want := "SSH_HOST_KEY: no line holds a key for prod.example.com (the lines name other hosts)"; got != want {
			t.Errorf("%q: error %q, want %q", line, got, want)
		}
	}
	_, other := newPublicKey(t)
	mine, mineLine := newPublicKey(t)
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST": "prod.example.com", "SSH_HOST_KEY": "ecdsa-box " + other + "\nprod.example.com " + mineLine}))
	if got := fingerprints(cfg.SSH.HostKeys); !slices.Equal(got, fingerprints([]ssh.PublicKey{mine})) {
		t.Errorf("HostKeys = %v, want only mine", got)
	}
}

func TestListedAndRevokedKeyIsRevoked(t *testing.T) {
	k1, l1 := newPublicKey(t)
	k2, l2 := newPublicKey(t)
	both := "@revoked ssh.example.com " + l1 + "\nssh.example.com " + l1
	got := loadErr(t, sshVars(t, map[string]string{"SSH_HOST_KEY": both}))
	if want := "SSH_HOST_KEY: every key for ssh.example.com is marked @revoked"; got != want {
		t.Errorf("error %q, want %q", got, want)
	}
	cfg := mustLoad(t, sshVars(t, map[string]string{"SSH_HOST_KEY": both + "\nssh.example.com " + l2}))
	if !slices.Equal(fingerprints(cfg.SSH.HostKeys), fingerprints([]ssh.PublicKey{k2})) ||
		!slices.Equal(fingerprints(cfg.SSH.Revoked), fingerprints([]ssh.PublicKey{k1})) {
		t.Errorf("HostKeys = %v, Revoked = %v", fingerprints(cfg.SSH.HostKeys), fingerprints(cfg.SSH.Revoked))
	}
}
