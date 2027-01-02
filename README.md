<p align="center">
  <img src="web/public/android-chrome-192x192.png" width="96" height="96" alt="apiaight logo">
</p>

# apiaight

apiaight is a web dashboard for [Apache APISIX](https://apisix.apache.org/) 3.x. It works only
through the APISIX Admin API: it reads and writes routes, services, upstreams and the rest, the
same objects you would `curl`. Run it as one HTML file that you open from disk or put on any web
server, or as a small Docker image that also proxies the Admin API.

apiaight is an independent project. It is not part of Apache APISIX and is not endorsed by the
Apache Software Foundation.

## Why

APISIX ships a dashboard at `/ui` on the Admin API port. On a gateway with many routes it is hard
to work with: the routes page cannot be sorted and you cannot choose its columns, a lot of the
text is grey on grey, and each edit page is one very long form. apiaight is a second dashboard for
the same Admin API, built to fix those things.

## What it does

- **The Admin API's resources:** routes, stream routes, services, upstreams, consumers and their
  credentials, consumer groups, SSL certificates, secrets, global rules, plugin configs, plugin
  metadata and protos. Each can be listed, created, edited and deleted.
- **A routes list you can work with:** sort by any column, choose and reorder the columns
  (host, URI, methods, upstream, service, plugins, status, priority, labels, updated time, ID and
  more), search every field, filter by status, host, method, plugin, service or label, group by
  host, and enable, disable or delete many routes at once.
- **Search by field in every list:** `plugin=key-auth`, `host:example.com`, `-status=disabled`,
  with suggestions from your own data. See [Searching a list](#searching-a-list).
- **Short edit pages:** every editor is split into tabs, and a stored object opens locked, at
  full contrast. Press Edit to change it.
- **Plugin forms built from the schemas your APISIX reports,** so plugins added in a newer APISIX
  get a form too. Each plugin config is checked in the browser before it is saved; APISIX's own
  check on save has the final word.
- **A JSON tab on every editor.** Fields that no form shows are kept when you save from the form.
- **Search everything** with the command palette (⌘K or Ctrl K).
- **Light and dark themes.** Body and secondary text meet WCAG AA contrast (4.5:1) in both.
- **On a phone too,** upright or on its side: a list becomes cards, the sidebar a menu behind a
  button, and a dialog a sheet at the bottom. Editing, plugin forms, search, filters and actions on
  many objects at once all work there by touch. A window up to 768 px wide on a computer gets the
  same layout.
- **Several APISIX instances:** save connections (for example staging and production) and switch
  between them. Each browser tab keeps its own: switching in one tab leaves the others where they
  are, and a link opened in a new tab goes to the instance it came from. A connection that you
  remove in one tab goes on working in the tabs that are on it, until you close or reload them. A
  key can be kept for one tab only.
- **A viewer key gives a read-only UI.**

## Screenshots

The routes list:

![The routes list, light theme](docs/screenshots/routes-light.png)
![The routes list, dark theme](docs/screenshots/routes-dark.png)

A route, with a plugin's form open:

![A route editor, light theme](docs/screenshots/route-editor-light.png)
![A route editor, dark theme](docs/screenshots/route-editor-dark.png)

On a phone: a list, the menu, an upstream's nodes, and a route's plugins in the dark theme:

![The phone layout](docs/screenshots/phone.png)

## Three ways to run it

| | Single file | Static folder | Docker |
|---|---|---|---|
| What you get | `apiaight.html` | the single file as `index.html`, with its licence files | the image `ghcr.io/samwang8891/apiaight` |
| Who calls the Admin API | your browser | your browser | the apiaight server |
| Where the admin key lives | your browser | your browser | your browser, or the server |
| APISIX must allow | your browser's IP | your browser's IP | the container's IP |

Each release publishes the Docker image to GitHub's container registry, for `linux/amd64` and
`linux/arm64`, and attaches the static folder, as `apiaight-<version>-static.zip`, to its page under
[Releases](../../releases). You can build all three from this repository as well. You need Node.js
26 (or 22.22.2 and later 22.x) for the web builds and Docker for the image (`make` targets are listed under
[Development](#development)). On a fresh checkout, the first `make` target that builds the web app
installs its dependencies first (`cd web && npm ci`).

## Quick start: single file

```sh
make single          # writes dist/apiaight.html (and its licence files)
```

Open `dist/apiaight.html` in your browser (double-click it; it works from `file://`, and from any
web server too). Enter the Admin API address, such as `http://127.0.0.1:9180`, and an admin key
(see [Admin keys](#admin-keys)).
apiaight checks them with one small request, then saves the connection in this browser. Opened from
disk, it keeps the key for the current tab only unless you tick "Remember the key on this device";
[Security notes](#security-notes) says why.

The file holds everything (scripts, styles, icons), about 1.8 MB, and loads nothing else. Your
browser talks to the Admin API directly, so APISIX must allow it; see
[What APISIX must allow](#what-apisix-must-allow-for-the-browser-modes).

## Quick start: static folder

Download `apiaight-<version>-static.zip` from the latest release under [Releases](../../releases),
or build it:

```sh
make static          # writes dist/apiaight-static.zip (and dist/apiaight.html, and its licence files)
```

Unzip it and open `index.html`: double-click it (it works from `file://`), or put the folder in any
web server's directory, at any path (it uses hash routing, so it needs no rewrite rules). Connect as
above. `index.html` is the single file, so it loads nothing else. The page first asks for
`config.json` next to itself to find out whether apiaight's own server is behind it; on a plain file
server that request answers 404, and from disk it fails. Both are expected. On a host that answers it
with a server error, the Connect page says that it couldn't tell; connect there all the same.

## Admin keys

apiaight has no users of its own: it acts with an APISIX admin key. The keys are in APISIX's
`config.yaml`; each has a role, `admin` (read and write) or `viewer` (read only, which apiaight
shows as a read-only UI):

```yaml
deployment:
  admin:
    admin_key_required: true    # the default
    admin_key:
      - name: admin
        key: 0f4c2b9e7d1a6c35e8b04f92a7d3c618   # a long random string: openssl rand -hex 16
        role: admin
      - name: viewer
        key: 9b27e04d5c13f8a6b0e49d72c5f18a3e
        role: viewer
    admin_api_version: v3       # the default in APISIX 3.20; apiaight needs it (see Supported APISIX versions)
```

Restart APISIX after changing `config.yaml`. The keys above are examples: make your own.

## What APISIX must allow (for the browser modes)

In the single-file and static modes the browser calls the Admin API itself. In APISIX's
`config.yaml`:

```yaml
deployment:
  admin:
    enable_admin_cors: true     # the default; it must stay on
    allow_admin:                # the default is 127.0.0.0/24
      - 127.0.0.0/24
      - 192.168.1.0/24          # add the network your browser connects from
    admin_listen:
      ip: 0.0.0.0               # listen beyond loopback if the browser is on another machine
      port: 9180
```

- `allow_admin` is checked against the address APISIX sees: the browser's own machine, not a
  server. With APISIX in Docker, published ports often make requests appear to come from the
  Docker gateway rather than from `127.0.0.1`.
- `enable_admin_cors` must stay `true`: it is what lets a page from another origin (including a
  `file://` page) read the Admin API's answers.
- A page served over `https://` cannot call an `http://` Admin API: browsers block mixed content
  (except, in Chrome for one, to an APISIX on the same machine at `http://127.0.0.1`). Serve the
  static folder over `http://`, open its `index.html` (or the single file) from disk, or put the
  Admin API behind HTTPS too.

## Searching a list

Words in a list's search box match any field, each on its own; `"my route"`, in quotes, is looked for
as it is. To search one field, name it:

| Type                              | To find                                                      |
| --------------------------------- | ------------------------------------------------------------ |
| `host=api.example.com`            | exactly this host                                            |
| `host:example`                    | a host that contains `example`                               |
| `plugin=key-auth,jwt-auth`        | either plugin                                                |
| `plugin=key-auth plugin=cors`     | both plugins                                                 |
| `-plugin=key-auth`                | routes `key-auth` does not run on                            |
| `plugin-off=key-auth`             | routes where `key-auth` is set but does not run              |
| `service=""`                      | routes with no service                                       |
| `health=incomplete`               | health checks that APISIX does not run in full               |
| `name="my route"`                 | a value with a space or a comma, in quotes                   |
| `status=enabled uri:/v1 billing`  | all of these at once, `billing` in any field                 |

Upper and lower case are the same. The box suggests fields as you type and, after `=` or `:`, the
values your objects hold; ↓ in an empty box (or the button at its end) lists every field of that
list. The search is kept in the page's address, so a bookmark or a link opens it again.

What a route gets from elsewhere counts: `host` and `node` include its service's, and `plugin` the
plugins of its service and plugin config, but not those of global rules. `service`, `upstream`,
`plugin-config` and `group` take a name or an ID, and `upstream=inline` finds objects with an
upstream of their own: on those, `health` goes by that upstream's health checks. A host is compared as
it is written: `host=a.example.com` does not find `*.example.com`. Secrets are never searched or
suggested.

When something a condition or a quick filter needs could not be loaded (the services, say), the rows it
can't decide on are left out, and a line above the list says how many and why.

## Quick start: Docker

The image serves the app and proxies `/apisix/admin` to APISIX, so the browser talks only to
apiaight, and only the container needs to be in `allow_admin`.

Each release publishes it as `ghcr.io/samwang8891/apiaight`, for `linux/amd64` and `linux/arm64`,
tagged with its version (`1.2.0`), its minor and major version (`1.2`, `1`), and `latest`. The
examples below run `latest`; pin a version to update on your own schedule. To run this checkout's
own build instead, build it and use `apiaight:local` in place of the image's name:

```sh
make docker          # docker build -t apiaight:local .
```

### The key in the browser (the default)

```sh
docker run --rm -p 127.0.0.1:8080:8080 --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --network apisix_default \
  -e APISIX_ADMIN_URL=http://apisix:9180 \
  ghcr.io/samwang8891/apiaight
```

Open <http://127.0.0.1:8080>. apiaight asks only for the admin key ([Admin keys](#admin-keys));
the server passes it to APISIX with each request and never stores or logs it.

### The key on the server, with Basic auth

```sh
docker run --rm -p 127.0.0.1:8080:8080 --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true \
  --network apisix_default \
  -e APISIX_ADMIN_URL=http://apisix:9180 \
  -e APISIX_ADMIN_KEY_FILE=/run/secrets/apisix_admin_key \
  -v "$PWD/apisix_admin_key.txt:/run/secrets/apisix_admin_key:ro" \
  -e BASIC_AUTH_USER=admin \
  -e BASIC_AUTH_PASSWORD_FILE=/run/secrets/apiaight_password \
  -v "$PWD/apiaight_password.txt:/run/secrets/apiaight_password:ro" \
  ghcr.io/samwang8891/apiaight
```

With `APISIX_ADMIN_KEY` (or `APISIX_ADMIN_KEY_FILE`) set, the server adds the key to every request
and the browser asks for nothing, so anyone who can open the page has full Admin API access.
Put Basic auth (or your own authentication) in front of it. Without Basic auth the server logs a
`WARNING` at start. With Basic auth on, the browser shows the tab icon only after you sign in.

The image runs as UID 65532, so the two files must be readable by that user: `chmod 0444` them,
or `chown 65532` them and keep `0400`. On Linux, a `0600` file of your own is unreadable through
the mount, and apiaight stops with "APISIX_ADMIN_KEY_FILE: the file it names cannot be read as UID
65532: permission denied" (Docker on macOS maps the file's owner, so there such a file is
readable).

### Joining APISIX's network

`APISIX_ADMIN_URL` is the Admin API as the container reaches it. When APISIX runs in Docker,
attach apiaight to its network (`docker network ls` lists them; a compose project `apisix` has
`apisix_default`) and use the service name, such as `http://apisix:9180`. Then:

- APISIX's `admin_listen.ip` must not be `127.0.0.1` (the default `0.0.0.0` is fine).
- `allow_admin` must include the container's address. `docker network inspect apisix_default`
  shows the network's subnet, such as `172.18.0.0/16`; add that.

If APISIX's Admin API is unreachable, proxied requests answer `502` with a message naming the
address and the error, and the app says "APISIX can't be reached from the apiaight server" with
that message. When a save was sent but not answered, because the connection broke or 60 seconds
passed, the message adds that a change may have been made all the same.

### An `https://` Admin API

With an `https://` `APISIX_ADMIN_URL`, apiaight checks APISIX's certificate against the image's CA
bundle and the host name in the URL; the check cannot be switched off. APISIX's `https_admin`
usually has a certificate from a private CA: mount that CA's certificate and point `SSL_CERT_FILE`
at it (the file may hold just that CA):

```sh
  -v "$PWD/apisix-ca.pem:/etc/apiaight/apisix-ca.pem:ro" \
  -e SSL_CERT_FILE=/etc/apiaight/apisix-ca.pem \
  -e APISIX_ADMIN_URL=https://apisix:9180 \
```

The certificate must name the host in `APISIX_ADMIN_URL` (here `apisix`). apiaight presents no
client certificate, so an Admin API that requires one (`admin_api_mtls.admin_ssl_ca_cert`) is not
supported.

### Through an SSH tunnel

Use it when APISIX's Admin API listens only on `127.0.0.1` of another machine, as it should when
nothing else needs it. apiaight's server signs in to that machine over SSH and reaches the Admin API
from there, so the Admin API stays closed to the network and apiaight needs only an SSH account on
that machine.

```sh
docker run --rm -p 127.0.0.1:8080:8080 --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true \
  -e APISIX_ADMIN_URL=http://127.0.0.1:9180 \
  -e SSH_HOST=ssh.example.com \
  -e SSH_USER=apiaight \
  -e SSH_KEY_FILE=/run/secrets/ssh_key \
  -v "$PWD/ssh_key:/run/secrets/ssh_key:ro" \
  -e SSH_HOST_KEY='ssh.example.com ssh-ed25519 AAAAC3Nza...' \
  ghcr.io/samwang8891/apiaight
```

- **`APISIX_ADMIN_URL` is read from the SSH machine's side.** `http://127.0.0.1:9180` is the APISIX
  on that machine, so `allow_admin`'s default (`127.0.0.0/24`) already admits it and APISIX needs no
  change. A name is resolved there, not in the container. `https://` works as before, inside the
  tunnel.
- **Signing in.** `SSH_USER` is required, with a private key (`SSH_KEY_FILE`, the absolute path of
  a mounted file: OpenSSH, PEM or PKCS#8; `SSH_KEY_PASSPHRASE` or `SSH_KEY_PASSPHRASE_FILE` for one
  with a passphrase), a password (`SSH_PASSWORD` or `SSH_PASSWORD_FILE`), or both. With both, the
  key is tried first; the password also answers keyboard-interactive prompts. The key file must be
  readable by UID 65532, like the secret files above (`chmod 0444`, or `chown 65532` and keep
  `0400`). A PKCS#8 key with a passphrase (`BEGIN ENCRYPTED PRIVATE KEY`) cannot be read:
  `ssh-keygen -p -f <key file>` saves it in OpenSSH's form, with the same passphrase or a new one.
  For an ed25519 key, do that on Linux: macOS's own `ssh-keygen` cannot read it, and calls the right
  passphrase incorrect.
- **`SSH_HOST`** is `host` or `host:port` (port 22 by default). Setting it turns the tunnel on, and
  then `SSH_USER`, a way to sign in, and the host key are all required.

#### The SSH server's host key

`SSH_HOST_KEY` (or `SSH_HOST_KEY_FILE`) is required: without it apiaight cannot tell your server
from an impostor, and an impostor would receive the admin key and the SSH password. apiaight never
accepts an unknown key and never trusts the first one it sees. To get the key:

1. On a machine you trust, scan it into a file:
   `ssh-keyscan -t ed25519 -p <port> <host> > host_key`.
2. Check that the file holds your server's key. On the SSH server, print the fingerprint of its own
   key; on your side, print the fingerprint of the file. The two `SHA256:` fingerprints must be
   equal:

   ```sh
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub   # on the SSH server
   ssh-keygen -lf host_key                            # on your side
   ```

   Check the file you will use, not a second scan: someone intercepting the connection could answer
   two scans differently.
3. Paste the line from `host_key` into `SSH_HOST_KEY`, or mount `host_key` and name it in
   `SSH_HOST_KEY_FILE` (a file may hold several lines). A `known_hosts` file works too.

Lines are as `ssh-keyscan` prints them, with or without the host name in front, and host names may
be plain or hashed. Only keys for `SSH_HOST` count (for a port other than 22, the line names
`[host]:port`); a line for other hosts is skipped, whatever it holds. A key marked `@revoked` is
refused. Of the lines for `SSH_HOST`, those with `@cert-authority`, a host pattern (`*`, `?`, `!`) or
a type of key that apiaight cannot read are not supported: it stops at start with a message saying so.

#### What the SSH server must allow

apiaight needs local TCP forwarding (what `ssh -L` uses; sshd's `AllowTcpForwarding`, on by
default) to the Admin API's address, and nothing else: it never runs a command or opens a shell.
Keep the account to that one use with a `Match` block at the end of `sshd_config` (it runs to the
next `Match` or the end of the file), then reload sshd. It holds for a password as for a key, and
refuses remote forwarding (`ssh -R`) too:

```
Match User apiaight
    AllowTcpForwarding local
    PermitOpen 127.0.0.1:9180
    ForceCommand /bin/false
    PermitTTY no
    X11Forwarding no
    AllowAgentForwarding no
    AllowStreamLocalForwarding no
```

With a key, also put these options before it in the account's `authorized_keys`, so that the key
stays limited where the `Match` block is missing (alone, they leave `ssh -R`, Unix-socket forwarding
and the password open). The forced command applies to commands and shells, never to the forwarded
connections apiaight opens:

```
restrict,port-forwarding,permitopen="127.0.0.1:9180",command="/bin/false" ssh-ed25519 AAAA... apiaight
```

`PermitOpen` and `permitopen` must name the host and port of `APISIX_ADMIN_URL` exactly as written
there: sshd compares them as text and looks up no name, so `localhost:9180` is not `127.0.0.1:9180`.
A mismatch shows as the tunnel's refusal: "the SSH server refused to forward to 127.0.0.1:9180
(check AllowTcpForwarding and PermitOpen for apiaight in sshd_config, or permitopen in its
authorized_keys)".

#### When it fails

A settings mistake stops the server at start (exit 2) with a message naming the setting. An SSH
machine that is down does not: the server tries the tunnel at start and logs the outcome (the
start-up line names the tunnel with `ssh=` and `ssh_host_keys=`, and a second line says whether it
connected), and connects again when a request needs it. One SSH connection serves every request; a
dropped one is replaced on the next request, and so is one that stays silent for 10 to 15 seconds
while a request needs it. A read is then sent again over the new one. A save that was already on its
way is never sent twice: the app says that the connection broke before APISIX answered, and that a
change may have been made all the same.

When the tunnel cannot be used, proxied requests answer `502`, and the app says "APISIX can't be
reached from the apiaight server" followed by the server's sentence, such as:

```
apiaight: cannot reach the APISIX Admin API at 127.0.0.1:9180: through SSH to
apiaight@ssh.example.com:22: the SSH server's host key (SHA256:abc...) does not match
SSH_HOST_KEY: the key changed, or someone is intercepting the connection; apiaight waits
30 s before it tries again
```

After a refused sign-in or host key, apiaight gives that answer for 30 seconds without connecting
again: sshd and tools such as fail2ban block an address that keeps failing to sign in. What you
correct on the SSH machine therefore works within 30 seconds, without a restart; a corrected
setting of apiaight's needs one, like any setting.

`/healthz` reports apiaight itself, not the tunnel.

### With compose

[`compose.yaml`](compose.yaml), for a deployment, runs the released image (`latest`) with a read-only
root file system, no capabilities, `no-new-privileges`, the port bound to `127.0.0.1:8080`, and the
built-in health check. Its comments show both key modes, Basic auth, secrets files and joining an
external network.

```sh
docker compose up -d
docker compose pull && docker compose up -d     # later: update to the latest release
```

[`compose.dev.yaml`](compose.dev.yaml), for development, builds this checkout's image instead and
runs it against the dev APISIX; see [Development](#development).

### Behind a reverse proxy

To serve apiaight under a name, for example `https://apisix-admin.example.com`:

- Pass the `Host` header through unchanged. With nginx:

  ```nginx
  location / {
      proxy_pass http://127.0.0.1:8080;
      proxy_set_header Host $http_host;
  }
  ```

  nginx's default sends the upstream's own address instead. apiaight then refuses saves (the app
  says "The apiaight server refused this request: … refused a request from another origin"),
  because the page's origin no longer matches the `Host`, and its host name check (below) sees
  only that address, so it cannot stop DNS rebinding.
- Without Basic auth, set `ALLOWED_HOSTS=apisix-admin.example.com`: by default apiaight answers
  only requests for IP addresses and `localhost`.
- apiaight serves plain HTTP. Use HTTPS in front of it whenever the page is not on `localhost`:
  Basic auth credentials and admin keys are readable on an unencrypted network.

## Configuration

The server reads these environment variables once at start. A missing or malformed value stops it
with a message naming the variable.

| Variable | Meaning |
|---|---|
| `APISIX_ADMIN_URL` | Required. The Admin API, for example `http://apisix:9180` (`http` or `https`; a trailing `/apisix/admin` is accepted and dropped). |
| `APISIX_ADMIN_KEY` | Optional. If set, the server sends this key with every request (replacing any key the browser sends) and the browser asks for none. If unset, the browser asks for a key and the server passes it through. |
| `APISIX_ADMIN_KEY_FILE` | Optional. The absolute path of a file holding the key, such as `/run/secrets/apisix_admin_key`; wins over `APISIX_ADMIN_KEY`. Surrounding white space is trimmed; a relative path, or an empty or unreadable file, is an error. |
| `LISTEN` | The address to listen on. Default `:8080`. |
| `BASIC_AUTH_USER` | Optional. With a password, HTTP Basic auth in front of everything but `/healthz`. |
| `BASIC_AUTH_PASSWORD` | The Basic auth password. Setting only one of user and password is an error. |
| `BASIC_AUTH_PASSWORD_FILE` | The absolute path of a file holding the password; wins over `BASIC_AUTH_PASSWORD`. Trimmed and checked like the key file. |
| `ALLOWED_HOSTS` | Optional. Comma-separated host names (no scheme, no port) apiaight may be opened under, besides IP addresses and `localhost`. `*` turns the check off. Not needed with Basic auth. |
| `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` | Ignored on purpose: apiaight always connects to `APISIX_ADMIN_URL` directly, never through a forward proxy (Docker can set these in every container). |
| `SSL_CERT_FILE` | Optional. The path of a file with a CA certificate (PEM) to trust for an `https://` Admin API, and checked only for one; see [An `https://` Admin API](#an-https-admin-api). |
| `SSH_HOST` | Optional. The SSH server for a tunnel to the Admin API, as `host` or `host:port` (port 22 by default). Setting it turns the tunnel on; see [Through an SSH tunnel](#through-an-ssh-tunnel). Any other `SSH_*` variable without it is an error. |
| `SSH_USER` | Required with `SSH_HOST`. The account apiaight signs in as. |
| `SSH_PASSWORD` | A password for that account. With `SSH_KEY_FILE` too, the key is tried first. |
| `SSH_PASSWORD_FILE` | The absolute path of a file holding the password; wins over `SSH_PASSWORD`. Trimmed and checked like the key file. |
| `SSH_KEY_FILE` | The absolute path of a mounted private key (OpenSSH, PEM or PKCS#8), readable by UID 65532. With `SSH_HOST`, a key, a password, or both are required. |
| `SSH_KEY_PASSPHRASE` | The passphrase of the key in `SSH_KEY_FILE`, if it has one. |
| `SSH_KEY_PASSPHRASE_FILE` | The absolute path of a file holding the passphrase; wins over `SSH_KEY_PASSPHRASE`. |
| `SSH_HOST_KEY` | Required with `SSH_HOST` (or `SSH_HOST_KEY_FILE`). The SSH server's public host key: lines as `ssh-keyscan` prints them, with or without the host name. See [The SSH server's host key](#the-ssh-servers-host-key). |
| `SSH_HOST_KEY_FILE` | The absolute path of a file holding those lines, or a `known_hosts` file; wins over `SSH_HOST_KEY`. |

Errors about a variable name it and say what is wrong, but never repeat a key, a password, or
anything in a URL beyond `scheme://host:port`. Nor do they repeat the value of a `_FILE` variable,
not even the path: a secret pasted there by mistake can look like one. The error names the variable
and says why: the file it names does not exist, cannot be read as UID 65532, or is empty.

The server answers:

- `/`, and the app's files: the web app.
- `/config.json`: `{"adminBase":"apisix/admin","keyRequired":true}`, which tells the app it is
  behind apiaight's server and whether to ask for a key.
- `/apisix/admin` and everything under it: the Admin API proxy (`GET`, `HEAD`, `POST`, `PUT`,
  `PATCH`, `DELETE`, `OPTIONS`; bodies up to 16 MiB). Every request must carry the header
  `X-Apiaight-Request: 1`, which the app sends and other web pages cannot (see
  [Security notes](#security-notes)). From a script:

  ```sh
  # key on the server
  curl -H 'X-Apiaight-Request: 1' http://127.0.0.1:8080/apisix/admin/routes
  # key in the browser mode: send the key too
  curl -H 'X-Apiaight-Request: 1' -H 'X-API-KEY: <admin key>' http://127.0.0.1:8080/apisix/admin/routes
  ```

  With Basic auth on, add `-u <user>:<password>` to either command; without it the server answers
  `401` (`apiaight: sign-in required`).

  Answers the server makes itself (a refused request, or `502` when APISIX cannot be reached)
  carry `X-Apiaight-Refusal` with a one-word reason (`header`, `origin`, `host`, `auth`, `path`,
  `method`, `size`, `request` when the request body could not be read, `upstream`) and a JSON
  `error_msg`; APISIX's own answers pass through without it.
- `/healthz`: `ok`, without authentication. `apiaight -healthcheck` requests it from the server at
  `LISTEN` and exits 0 when healthy; the image and `compose.yaml` use it as the health check.

It logs one line per request (method, path, status, duration, client address) to standard
output, except for `/healthz`; `incomplete=true` at its end means that the answer broke off before
its end, whatever the status says. When a request body cannot be read, it also logs the path and a
one-word reason (`timeout`, `truncated` or `malformed`), never the parser's message, which can quote
the client's data.

## Security notes

- **Where the key lives.** Single file and static folder: in your browser's local storage, or for
  the current tab only if you untick "Remember the key on this device"; requests go straight from
  the browser to APISIX. Docker without a server key: the same, and the server only passes the key
  on. Docker with a server key: in the container's environment or secret file; it never reaches the
  browser.
- **Opened from disk, apiaight does not remember the key unless you tick the box.** Browsers can give
  all local HTML files one local storage (Chrome does), so any other HTML file you open from disk,
  such as an attachment or a download, could read a remembered key and use it. A key kept for the
  current tab is safe from such a file, unless you open the file in that same tab.
- **The server-key mode without Basic auth gives full Admin API access to anyone who can open the
  page.** Keep the port on `127.0.0.1` (as `compose.yaml` does), or set `BASIC_AUTH_*`.
- **A viewer key gives a read-only UI.** APISIX refuses its writes; apiaight notices at the first
  refused write and shows the connection as read-only until the page is reloaded or another key is
  entered.
- **Other web pages cannot use the proxy.** It requires a custom header that a page on another
  origin cannot send without permission the server never gives, and it refuses requests whose
  `Origin` names another host or port, or whose `Sec-Fetch-Site` is `cross-site` or `same-site`
  (a sibling subdomain is another origin too). It also answers only requests for IP addresses,
  `localhost` and the names in `ALLOWED_HOSTS` (any name once Basic auth is on), so an attacker's
  domain that resolves to your apiaight (DNS rebinding) gets nothing.
- **What reaches APISIX and the logs.** The browser's `Authorization` (Basic auth) and cookies are
  never forwarded to APISIX. Nor are the headers in which a reverse proxy passes on the browser's
  address: `Forwarded`, `X-Forwarded-Host`, `X-Forwarded-Proto`, and every header whose name ends in
  `Forwarded-For`, `IP`, `IPv4`, `IPv6`, `Addr` or `Address`, such as `X-Real-IP` and
  `X-Azure-ClientIP`. `allow_admin` and APISIX's log see where the connection comes from, which is
  apiaight or, with a tunnel, the SSH machine. That connection never goes through `HTTP_PROXY`. The
  server never logs or prints keys, credentials, query strings or request bodies, not even in an
  error about a malformed setting.
- **The SSH tunnel's host key is required.** With `SSH_HOST`, apiaight refuses to start without
  `SSH_HOST_KEY` (or `_FILE`) and checks the SSH server against it on every connection; there is
  no "accept any key" and no trust on first use. Without the check, anyone who could intercept the
  connection could pose as your SSH server and receive the admin key and the SSH password. Get the
  key as described in [The SSH server's host key](#the-ssh-servers-host-key), and keep the account
  to forwarding to the Admin API as described in
  [What the SSH server must allow](#what-the-ssh-server-must-allow).
- **Content Security Policy (Docker mode).** Every response from apiaight's server carries:

  ```
  default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline';
  img-src 'self' data:; font-src 'self' data:; connect-src 'self'; manifest-src 'self';
  frame-ancestors 'none'; base-uri 'self'; form-action 'self'
  ```

  - `script-src 'self' 'unsafe-eval'`: scripts load only from apiaight's own origin; inline and
    foreign scripts are blocked. `'unsafe-eval'` lets scripts already running in the page turn
    text into code (`eval`, `new Function`). It is there because the form validator (Ajv)
    compiles each JSON schema your APISIX reports into a function, in the browser; without it the
    plugin forms lose their checks and their conditional fields.
  - `style-src 'self' 'unsafe-inline'`: stylesheets from apiaight's origin, and any inline style
    (style elements and attributes), which the code editor and the app's components set.
  - `connect-src 'self'`: the page may connect only to apiaight itself; in Docker mode it never
    calls APISIX directly.
  - Images and fonts come from apiaight or `data:` URLs; no site may frame the page.
- **The static folder and the single file have no such header at all:** no server of apiaight's
  sends them headers (the static folder gets whatever your web server adds). Their scripts are
  inline, so a Content-Security-Policy your web server adds must allow inline scripts. Neither holds
  a key; the key you type stays in that browser.

## Supported APISIX versions

Developed against APISIX 3.20 with the etcd-backed Admin API (the `traditional` deployment
role); every CI run tests it against 3.20 and against the newest APISIX release (see
[CI and releases](#ci-and-releases)). Older 3.x releases should mostly work: resource types an
APISIX does not have are detected and hidden. APISIX 2.x and the standalone (YAML) mode are not
supported.

apiaight needs the Admin API's v3 format, which is APISIX 3.20's default:
`deployment.admin.admin_api_version: v3`. With any other value (such as `v2`), APISIX answers in
the old format, with each object wrapped in `node` and a list in `node.nodes`. apiaight cannot
read that: the Connect page says "APISIX answered in the Admin API's v2 format", and the other pages
name the setting. Set it to `v3`, or remove the line, then restart APISIX. APISIX names the format
it uses in the `X-API-VERSION` header of each answer:

```sh
curl -si -H 'X-API-KEY: <admin key>' http://127.0.0.1:9180/apisix/admin/routes | grep -i '^x-api-version'
```

## Status

What is covered: every resource type of the 3.20 Admin API but one (the first limitation below), with
lists, tabbed editors, plugin forms, a JSON tab and the command palette, and the three ways to run it
described above.

Known limitations:

- A service's GraphQL cost decorations, the weights that the `graphql-limit-count` plugin counts
  with, are not shown. Manage them with the Admin API itself
  (`/apisix/admin/services/<id>/graphql_cost_decorations`). APISIX deletes them with their service,
  and apiaight does not say so when you delete one.
- Only what the Admin API offers: no metrics, logs or traffic data, no editing of APISIX's own
  `config.yaml`, no user accounts (access is whatever the admin key allows).
- Everything is loaded into the browser, which suits up to a few thousand objects per type.
- A viewer key is recognised only when a write is refused.
- The browser's checks of plugin configs cover what JSON Schema can express; some of APISIX's own
  checks run only when you save.
- In Docker mode the Content Security Policy allows `'unsafe-eval'`, for the form validator (see
  [Security notes](#security-notes)). Dropping it needs a validator that checks schemas without
  generating code.

[docs/known-issues.md](docs/known-issues.md) lists what is known to be wrong, incomplete or
surprising in this release, with workarounds, including where private keys are and are not hidden.

## Development

You need Node.js 26 (or 22.22.2 and later 22.x), Go 1.27 and Docker.

```sh
make dev-up     # APISIX 3.20 + etcd from dev/compose.yaml (the file says which host ports it uses)
                # APISIX_VERSION=3.21.0 make dev-up: another APISIX release
make seed       # sample routes, upstreams, consumers, SSL, ... (node dev/seed.mjs; --reset wipes first)
make web        # the Vite dev server (cd web && npm run dev); connect to the dev Admin API
make check      # web: type check, lint, unit tests; server: gofmt, go vet, go test
make dev-down   # stop the dev stack and drop its data
```

To try the Docker image built from your checkout against the dev stack, in proxy mode:

```sh
docker compose -f compose.dev.yaml up -d --build   # builds apiaight:local; http://127.0.0.1:28080
docker compose -f compose.dev.yaml down
```

Every `make` target that runs npm (`web`, `check`, `test`, `build`, `single`, `static`) first
runs `cd web && npm ci` when `web/package-lock.json` is newer than the last install `make` finished
(its stamp, `web/.npm-installed`), or when there is none; an install that failed or was interrupted is
redone. So after a pull that changes `web/package-lock.json`, the next `make` target installs again.
Run `cd web && npm ci` yourself before you use `npm` or `npx` in `web/` directly; that leaves the stamp
alone, so a `make` target after a changed lock file still installs once more.

The dev APISIX uses the admin key `apiaight-dev-admin-key` (and `apiaight-dev-viewer-key` for a
viewer), from `dev/apisix-config.yaml`; these are public test values. `make web` cannot use the
server's proxy; it is the static mode, so connect with the Admin API address from
`dev/compose.yaml` and the dev key.

The dev stack also runs an OpenSSH server (`dev/sshd`), to try and test the SSH tunnel. It shares
APISIX's network, so `127.0.0.1:9180` reached through it is APISIX's own Admin API. It listens on
port 2222 (`apisix:2222` on the dev network, `127.0.0.1:2222` from the host); the user is `apiaight`,
the password `apiaight-dev-ssh-password`, the private key `dev/sshd/client_ed25519` and the host key
`dev/sshd/ssh_host_ed25519_key.pub` (the line for `SSH_HOST_KEY`). These keys and the password are
public test values too: never use them for anything real. `make dev-up` rebuilds its image. The
account is restricted as [What the SSH server must allow](#what-the-ssh-server-must-allow)
describes: it runs no command and forwards only to `127.0.0.1:9180`. To reach the Admin API through
it by hand, `ssh -N -L 19999:127.0.0.1:9180 -p 2222 apiaight@127.0.0.1` (with the password) puts it
on `127.0.0.1:19999`.

Tests marked `.live.test.ts` run against a real APISIX and are skipped unless `APISIX_LIVE=1`:

```sh
cd web && APISIX_LIVE=1 npx vitest run src/api/client.live.test.ts
```

They read `APISIX_ADMIN_URL` and `APISIX_ADMIN_KEY` (defaults: the dev stack) and remove what they
create.

The end-to-end suite (Playwright, Chromium) drives the built app (`vite preview`) against a real
APISIX and checks what it stores through the Admin API and what it does through the gateway:

```sh
cd web && npx playwright install chromium   # once: the browser the suite drives
make dev-up                                 # the dev stack
make e2e                                    # builds the single file and the image, then runs the suite
```

`make e2e` builds what it tests (`make single`, and `make docker` for the image `$(IMAGE)`,
`apiaight:local` unless you pass `IMAGE=…`) and requires both to run. `cd web && npm run e2e`
(or `npm run e2e:ui`) runs the suite alone: then the image and `web/dist-single/apiaight.html` are
whatever was built last, and the proxy-mode and single-file specs are skipped, with the reason printed,
when either is missing. The suite builds and serves the app itself (`vite preview`); it does not reuse
a server already on the port unless `E2E_REUSE_SERVER=1`.

What a run leaves behind holds the keys it ran with. `web/test-results/` keeps a trace of each failed
test, with the `X-API-KEY` header of every request and the arguments of the scripts that store the
connection. `web/playwright-report/`, the HTML report written on every run, shows what each step typed,
the key entered on the Connect page included. Both are git-ignored. When `E2E_ADMIN_KEY` or
`E2E_VIEWER_KEY` is a real key, do not share them, and delete them afterwards
(`rm -rf web/test-results web/playwright-report`).

It resets the APISIX it points at to the seed data (`node dev/seed.mjs --reset`) before it starts,
and checks at the end that it holds exactly the seed again, every object as seeded. The proxy-mode
specs run the Docker image on APISIX's Docker network. By default it uses the dev stack; these
variables point it elsewhere:

| Variable | Default |
|---|---|
| `E2E_ADMIN_URL` | `http://127.0.0.1:19180` (the Admin API) |
| `E2E_ADMIN_KEY`, `E2E_VIEWER_KEY` | `apiaight-dev-admin-key`, `apiaight-dev-viewer-key` |
| `E2E_GATEWAY_URL` | `http://127.0.0.1:9080` (the gateway's HTTP listener) |
| `E2E_GATEWAY_HTTPS`, `E2E_GATEWAY_STREAM` | `127.0.0.1:9443`, `127.0.0.1:9100` (host:port) |
| `E2E_PREVIEW_PORT` | `4173` (where `vite preview` serves the app) |
| `E2E_DOCKER_NETWORK` | `apiaight-dev_default` (APISIX's Docker network) |
| `E2E_DOCKER_ADMIN_URL` | `http://apisix:9180` (the Admin API as seen on that network) |
| `E2E_SSH_HOST` | `apisix:2222` (the dev SSH server as seen on that network; empty skips the SSH tunnel tests) |
| `E2E_IMAGE` | `apiaight:local` (`make docker IMAGE=…` builds under another tag) |
| `E2E_REUSE_SERVER` | unset: build and serve the app; `1`: use whatever already answers on the preview port |
| `E2E_REQUIRE_PROXY` | unset: skip proxy mode without Docker or the image; `1` (as `make e2e` sets): fail |
| `E2E_REQUIRE_SINGLE` | unset: skip the single-file spec without the built file; `1` (as `make e2e` sets): fail |

The routes the suite creates proxy to the dev stack's etcd (`etcd:2379`, which answers `/version`),
so it needs no other upstream and no internet access.

On Linux with Docker running natively, each interface Docker adds for a container gets an IPv6
address about 1.5 s after the container starts, and Chromium then aborts the requests in flight
(`net::ERR_NETWORK_CHANGED`): a proxy-mode test can fail with failed GETs in its console. CI turns
IPv6 off for the interfaces Docker adds (`sudo sysctl -w net.ipv6.conf.default.disable_ipv6=1`,
before `make dev-up`); do the same on such a machine. Docker on macOS keeps its interfaces inside
its VM, where the browser does not see them.

Other targets: `make build` (the server with the web app embedded, at `bin/apiaight`),
`make docker` (the image `apiaight:local`), `make single` and `make static` (the exports in
`dist/`), `make test` (the tests, without the type check and lint).

## CI and releases

Every push to any branch, and every pull request, runs
[`.github/workflows/ci.yml`](.github/workflows/ci.yml):

- **Check:** `make check`.
- **Build:** `make build`, `make static` (the run's summary offers the exports, `dist/`, for
  download) and the image for `linux/amd64` and `linux/arm64`, not pushed.
- **APISIX:** for both the release `dev/compose.yaml` pins and the newest APISIX release with an
  image, the dev stack on that release, the seed, the live tests (`APISIX_LIVE=1`) and `make e2e`.
  The newest is looked up on each run, so a new APISIX release is tested from the next push on.

The version is the `version` in [`web/package.json`](web/package.json), `x.y.z`; a release is the
tag `vx.y.z`. On a push to `main`, once every job above passed, and when that version has no tag
yet, the run releases it:

- the image `ghcr.io/samwang8891/apiaight`, built for `linux/amd64` and `linux/arm64` and pushed
  with the tags `x.y.z`, `x.y`, `x` and `latest`;
- the tag `vx.y.z` on the pushed commit, and its GitHub release, with the static folder attached as
  `apiaight-x.y.z-static.zip` and notes generated from the changes since the last release.

A push that leaves the version as it was releases nothing (the run says so), and a version below the
latest release fails the run, since it would move `latest` backwards.
[`dev/release.mjs`](dev/release.mjs) makes that decision; `node dev/release.mjs` prints what the next
push to `main` would release.

Work happens on `dev`; to release, bump the version there and merge into `main` (a pull request
into `main` says in its run's summary what merging it releases):

```sh
cd web && npm version 1.2.0 --no-git-tag-version   # web/package.json and package-lock.json
```

A new package on GitHub's container registry is private, whatever the repository's visibility:
after the first release, make it public once, in the package's settings (Change visibility), so
that `docker pull` works without signing in.

## Project layout

```
web/               the app: React, TypeScript, Vite
  src/             its source and unit tests
  public/          icons and the web manifest
  vite.config.ts   the normal build (web/dist)
  vite.single.config.ts, singleFile.ts   the single-file build (web/dist-single/apiaight.html)
server/            the Go server (standard library and `golang.org/x/crypto/ssh`): static files, config.json, the proxy
  dist/            the web build embedded at compile time (copied in by make build or Docker)
dev/               the dev APISIX (compose.yaml, apisix-config.yaml), seed data, generators,
                   and what a push to main releases (release.mjs)
docs/              the design and plans, and the README's screenshots
.github/workflows/ CI for every push and pull request, and the release from main (ci.yml)
Dockerfile, Makefile
compose.yaml       the released image, for a deployment
compose.dev.yaml   the image built from this checkout, against the dev APISIX
```

## License

Apache License 2.0; see [LICENSE](LICENSE). The plugin descriptions and categories come from the
Apache APISIX documentation; see [NOTICE](NOTICE).

Every build ships the licence, the notice and the licences of the libraries it bundles
(`THIRD-PARTY-LICENSES.txt`, written by Vite):

- **The Docker image and `bin/apiaight`:** served by the app at `/LICENSE.txt`, `/NOTICE.txt`,
  `/THIRD-PARTY-LICENSES.txt` and `/GO-LICENSE.txt` (the licence of the Go runtime, standard
  library and `golang.org/x/crypto`, which the server is built with: the same text, which the build
  checks); the image also holds them under `/licenses/`.
- **The static zip** (`dist/apiaight-static.zip`; a release's `apiaight-<version>-static.zip`):
  `LICENSE.txt`, `NOTICE.txt` and `THIRD-PARTY-LICENSES.txt` at its root, beside `index.html`.
- **The single file** (`dist/apiaight.html`): it starts with a comment holding the notice and naming the
  licence; `make single` puts the three files beside it in `dist/`.
