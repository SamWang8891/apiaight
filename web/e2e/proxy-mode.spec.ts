// Proxy mode: the Docker image serving the app and its Admin API proxy (task-17-report.md). Builds
// nothing: it runs E2E_IMAGE (`make docker`) on APISIX's Docker network, one container per setup.
// Every container is labelled `apiaight-e2e=1` (and the run's pid), named before it is started, and
// removed afterwards by that name, among the labelled containers, whether or not it started; the
// spec's setup also removes labelled containers an earlier, interrupted run left behind. It never
// touches a container without the label. No secret is ever in docker's arguments (see `docker`).
//
// When Docker or the image is missing the spec is skipped, and the reason is printed; with
// E2E_REQUIRE_PROXY=1 (which `make e2e` sets) that is a failure instead. A missing Docker network,
// while APISIX answers, is a configuration error either way.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import { expectIconsServed, expectMarkBesideName } from './brand';
import { Admin, echoRoute, env, expect, openTab, save, t, test, uid, unlock } from './fixtures';
import { freePort, servePage } from './servers';

const LABEL = 'apiaight-e2e';

/**
 * One docker command; it gives up after `timeoutMs` (a hanging daemon must not hang the run). A value
 * that is a secret is never an argument (a failed command's message carries its arguments): it goes
 * in `vars`, the command's own environment, and the argument names it only (`-e APISIX_ADMIN_KEY`).
 */
function docker(args: string[], timeoutMs = 15_000, vars: Record<string, string> = {}): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs, env: { ...process.env, ...vars } }).trim();
}

const timedOut = (err: unknown) => (err as { code?: string }).code === 'ETIMEDOUT';
const NO_DOCKER = { reason: 'Docker is not available (no answer within 15 s)' };

type Unavailable = { reason: string; config?: true };

/** Why the spec cannot run here, or undefined. A probe that times out means Docker is not available. */
function unavailable(): Unavailable | undefined {
  try {
    docker(['version', '--format', '{{.Server.Version}}']);
  } catch (err) {
    return timedOut(err) ? NO_DOCKER : { reason: 'Docker is not available' };
  }
  try {
    docker(['image', 'inspect', env.image]);
  } catch (err) {
    if (timedOut(err)) return NO_DOCKER;
    return { reason: `the image ${env.image} is missing: build it with \`make docker\` (or set E2E_IMAGE)` };
  }
  try {
    docker(['network', 'inspect', env.dockerNetwork]);
  } catch (err) {
    if (timedOut(err)) return NO_DOCKER;
    return {
      config: true,
      reason: `E2E_DOCKER_NETWORK names no Docker network (${env.dockerNetwork}), although APISIX answers at ${env.adminUrl}: set it to the network of the APISIX container (docker network ls)`,
    };
  }
  return undefined;
}

const missing = unavailable();
const required = process.env.E2E_REQUIRE_PROXY === '1';
const skipped = missing !== undefined && !missing.config && !required;
if (missing) console.warn(`proxy-mode.spec.ts: ${skipped ? 'skipped' : 'cannot run'}: ${missing.reason}`);

// The dev SSH server's values (dev/sshd, dev/compose.yaml): public test values, like the dev admin keys.
const SSH_DIR = fileURLToPath(new URL('../../dev/sshd/', import.meta.url));
const SSH = { user: 'apiaight', password: 'apiaight-dev-ssh-password' };
const sshSkipped = env.sshHost === '';
if (sshSkipped) console.warn('proxy-mode.spec.ts: the SSH tunnel tests are skipped: E2E_SSH_HOST is empty');

/** A public key line (`ssh-ed25519 AAAA…`) of a key pair made now: a host key the dev SSH server does not have. */
function strangerHostKey(): string {
  const der = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' });
  const raw = der.subarray(der.length - 32);
  const field = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, b.length]), b]);
  return `ssh-ed25519 ${Buffer.concat([field(Buffer.from('ssh-ed25519')), field(raw)]).toString('base64')}`;
}

const BASIC = { username: 'e2e', password: 'e2e-basic-password' };

interface Container {
  name: string;
  url: string;
  port: number;
}

/** The name a setup's container gets: known before it is started, so it can always be removed. */
function containerName(mode: string): string {
  return `apiaight-e2e-${mode}-${process.pid}`;
}

/** Removes a container of this spec by its name, only if it carries the suite's label (absent is fine). */
function stop(name: string): void {
  try {
    const rows = docker(['ps', '-a', '--filter', `label=${LABEL}=1`, '--format', '{{.ID}} {{.Names}}']);
    for (const row of rows.split('\n').filter(Boolean)) {
      const [id, names] = row.split(' ');
      if (id && names?.split(',').includes(name)) docker(['rm', '-f', id]);
    }
  } catch {
    // Docker gone or the container already removed: nothing of ours is left to remove.
  }
}

/** Whether a process with this pid is alive on this machine. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string }).code === 'EPERM';
  }
}

/** Removes labelled containers whose run (by its pid label) is over: what an interrupted run left. */
function removeLeftovers(): void {
  const rows = docker(['ps', '-a', '--filter', `label=${LABEL}=1`, '--format', `{{.ID}} {{.Label "${LABEL}.pid"}}`]);
  for (const row of rows.split('\n').filter(Boolean)) {
    const [id, pid] = row.split(' ');
    if (id && !alive(Number(pid))) docker(['rm', '-f', id]);
  }
}

/**
 * Runs the image with these variables, published on a free loopback port; waits for /healthz. The
 * variables go in docker's own environment and are named in its arguments, never given there (the
 * admin key and the Basic auth password are among them). `mounts` are read-only bind mounts, each
 * `host-path:container-path`.
 */
async function start(name: string, vars: Record<string, string>, mounts: string[] = []): Promise<Container> {
  stop(name);
  const all = { APISIX_ADMIN_URL: env.dockerAdminUrl, ...vars };
  try {
    const port = await freePort();
    docker(
      [
        'run', '-d', '--name', name,
        '--label', `${LABEL}=1`, '--label', `${LABEL}.pid=${process.pid}`,
        '--network', env.dockerNetwork,
        '-p', `127.0.0.1:${port}:8080`,
        '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
        ...mounts.flatMap((m) => ['-v', `${m}:ro`]),
        ...Object.keys(all).flatMap((k) => ['-e', k]),
        env.image,
      ],
      60_000,
      all,
    );
    const url = `http://127.0.0.1:${port}`;
    await expect
      .poll(async () => (await fetch(`${url}/healthz`).then((r) => r.text()).catch(() => '')).trim(), { timeout: 30_000 })
      .toBe('ok');
    return { name, url, port };
  } catch (err) {
    stop(name);
    throw err;
  }
}

/** A raw request to the container, with whatever Host header the test wants. */
function raw(container: Container, path: string, headers: Record<string, string>): Promise<{ status: number; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: container.port, path, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** Records Content-Security-Policy violations in every page of the context. */
async function watchCsp(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return () => page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
}

test.describe('proxy mode (the Docker image)', () => {
  test.skip(skipped, missing?.reason ?? '');
  test.use({ connectAs: 'none' });
  test.beforeAll(() => {
    // Required here, or a configuration error: fail with the reason instead of skipping.
    if (missing) throw new Error(`proxy mode cannot run: ${missing.reason}`);
    removeLeftovers();
  });

  test.describe('with a server key', () => {
    const name = containerName('serverkey');
    let box: Container | undefined;
    test.beforeAll(async () => {
      box = await start(name, { APISIX_ADMIN_KEY: env.adminKey });
    });
    test.afterAll(() => stop(name));

    test('the routes list loads with no Connect page; requests carry X-Apiaight-Request and no key', async ({ page }) => {
      const admin = page.waitForRequest((r) => r.url().startsWith(`${box!.url}/apisix/admin/`));
      await page.goto(`${box!.url}/`);
      const main = page.getByRole('main');
      await expect(main.getByRole('heading', { level: 1, name: t('kind.routes.plural') })).toBeVisible();
      await expect(main.getByRole('link', { name: 'api-v1', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: t('connect.title') })).toHaveCount(0);
      const req = await admin;
      expect(req.headers()['x-apiaight-request']).toBe('1');
      expect(req.headers()['x-api-key'] === undefined, 'the browser sends no key: the server holds it').toBe(true);
    });

    // C5: a save goes through the container to APISIX, and APISIX holds it.
    test('an edit saved through the container is stored in APISIX', async ({ page }) => {
      const admin = new Admin();
      const id = `e2e-proxy-save-${uid()}`;
      await admin.put(`routes/${id}`, echoRoute(id, `${id}.e2e.test`));
      try {
        const stored = await admin.must(`routes/${id}`);
        await page.goto(`${box!.url}/#/routes/${id}`);
        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { level: 1, name: id })).toBeVisible();
        await unlock(page);
        await main.getByRole('textbox', { name: t('rt.general.desc') }).fill('saved through the container');
        // The PUT goes to the container (which adds the key), not to APISIX directly.
        const through = page.waitForRequest((r) => r.method() === 'PUT' && r.url() === `${box!.url}/apisix/admin/routes/${id}`);
        const write = await save(page);
        expect(write.status).toBeLessThan(300);
        const put = await through;
        expect(put.headers()['x-apiaight-request']).toBe('1');
        expect(put.headers()['x-api-key'] === undefined, 'the browser sends no key: the server holds it').toBe(true);
        expect(await admin.value(`routes/${id}`)).toEqual({ ...stored, desc: 'saved through the container' });
      } finally {
        await admin.del(`routes/${id}`);
      }
    });

    // C2: the image ships the licence, the notice and the bundled libraries' licences, served as text.
    test('serves LICENSE.txt, NOTICE.txt, THIRD-PARTY-LICENSES.txt and GO-LICENSE.txt as text, at the root', async () => {
      const files: [string, RegExp][] = [
        ['LICENSE.txt', /Apache License\s+Version 2\.0/],
        ['NOTICE.txt', /This product includes material from Apache APISIX/],
        ['THIRD-PARTY-LICENSES.txt', /^## react - \d/m],
        // The Go runtime and standard library the server is built with (F10).
        ['GO-LICENSE.txt', /Copyright \d{4} The Go Authors/],
      ];
      for (const [file, holds] of files) {
        const res = await fetch(`${box!.url}/${file}`);
        expect(res.status, file).toBe(200);
        expect(res.headers.get('content-type'), file).toBe('text/plain; charset=utf-8');
        expect(await res.text(), file).toMatch(holds);
      }
    });

    test('no Content-Security-Policy violation on the list, an editor, a plugin form and the JSON tab', async ({ page }) => {
      const violations = await watchCsp(page);
      await page.goto(`${box!.url}/#/routes`);
      await expect(page.getByRole('main').getByRole('link', { name: 'api-v1', exact: true })).toBeVisible();
      expect(await violations()).toEqual([]);
      await page.goto(`${box!.url}/#/routes/api-v1?tab=plugins`);
      const main = page.getByRole('main');
      await main.getByRole('button', { name: t('editor.edit'), exact: true }).click();
      await main.getByRole('button', { name: /^limit-count\b/ }).first().click();
      await expect(main.getByRole('group', { name: 'limit-count', exact: true }).getByRole('textbox', { name: /^count\b/ })).toBeVisible();
      expect(await violations()).toEqual([]);
      await openTab(page, t('editor.json.tab'));
      await expect(main.getByRole('textbox', { name: t('editor.json.label', { kind: t('kind.routes.singular') }) })).toBeVisible();
      await main.getByRole('button', { name: t('editor.discard'), exact: true }).click();
      expect(await violations()).toEqual([]);
    });

    test('a request without X-Apiaight-Request is refused (403), marked as the server’s refusal', async () => {
      const without = await fetch(`${box!.url}/apisix/admin/routes`);
      expect(without.status).toBe(403);
      expect(without.headers.get('x-apiaight-refusal')).toBe('header');
      const withIt = await fetch(`${box!.url}/apisix/admin/routes`, { headers: { 'X-Apiaight-Request': '1' } });
      expect(withIt.status).toBe(200);
    });

    test('a Host that is not an IP address or localhost is refused (403) without Basic auth', async () => {
      const named = await raw(box!, '/', { Host: 'apiaight.e2e.test' });
      expect(named.status).toBe(403);
      expect(named.headers['x-apiaight-refusal']).toBe('host');
      expect((await raw(box!, '/', { Host: `127.0.0.1:${box!.port}` })).status).toBe(200);
    });

    test.describe('a page on another origin', () => {
      test.use({ allowConsole: /^(failed|403) POST .*\/apisix\/admin\/routes/ });
      test('cannot create a route with a text/plain POST', async ({ page }) => {
        const admin = new Admin();
        const before = (await admin.list('routes')).length;
        const evil = await servePage('<!doctype html><title>elsewhere</title><p>another origin</p>');
        try {
          await page.goto(evil.url);
          // The answer to the POST itself: apiaight refuses it as another origin's, before APISIX. The
          // page only gets an opaque answer (no-cors), so its headers are read from the network layer.
          const cdp = await page.context().newCDPSession(page);
          await cdp.send('Network.enable');
          const raw: { status: number; headers: Record<string, string> }[] = [];
          cdp.on('Network.responseReceivedExtraInfo', (e) => raw.push({ status: e.statusCode, headers: e.headers }));
          const answer = page.waitForResponse((r) => r.url() === `${box!.url}/apisix/admin/routes` && r.request().method() === 'POST');
          await page.evaluate(async (target) => {
            await fetch(`${target}/apisix/admin/routes`, {
              method: 'POST',
              mode: 'no-cors',
              headers: { 'Content-Type': 'text/plain' },
              body: JSON.stringify({ name: 'e2e-proxy-evil', uri: '/evil', upstream: { nodes: { '127.0.0.1:1': 1 } } }),
            }).catch(() => undefined);
          }, box!.url);
          expect((await answer).status()).toBe(403);
          await expect
            .poll(() => raw.filter((r) => r.status === 403).map((r) => Object.entries(r.headers).find(([k]) => k.toLowerCase() === 'x-apiaight-refusal')?.[1]))
            .toEqual(['origin']);
          const after = await admin.list('routes');
          expect(after).toHaveLength(before);
          expect(after.some((r) => r.value.name === 'e2e-proxy-evil')).toBe(false);
        } finally {
          await evil.close();
          // Whatever the assertions found: a POST that got through would have made a route; it goes.
          for (const { value } of await admin.list('routes')) if (value.name === 'e2e-proxy-evil') await admin.del(`routes/${String(value.id)}`);
        }
      });
    });

    for (const scheme of ['light', 'dark'] as const) {
      test(`${scheme}: the icons and the manifest load, and the sidebar shows the mark beside the name`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(`${box!.url}/#/routes`);
        await expect(page.getByRole('main').getByRole('link', { name: 'api-v1', exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(scheme);
        await expectIconsServed(page);
        await expectMarkBesideName(page, 'sidebar');
      });
    }
  });

  test.describe('without a server key', () => {
    const name = containerName('keymode');
    let box: Container | undefined;
    test.beforeAll(async () => {
      box = await start(name, {});
    });
    test.afterAll(() => stop(name));

    test('the Connect page asks only for the key, and a good key opens the routes list', async ({ page }) => {
      await page.goto(`${box!.url}/`);
      await expect(page.getByRole('heading', { level: 1, name: t('connect.title') })).toBeVisible();
      await expect(page.getByRole('textbox', { name: t('connect.url') })).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: t('connect.name') })).toHaveCount(0);
      await page.getByRole('textbox', { name: t('connect.key') }).fill(env.adminKey);
      await page.getByRole('button', { name: t('connect.submit') }).click();
      await expect(page.getByRole('main').getByRole('link', { name: 'api-v1', exact: true })).toBeVisible();
    });

    for (const scheme of ['light', 'dark'] as const) {
      test(`${scheme}: the Connect page shows the mark beside the name`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(`${box!.url}/`);
        await expect(page.getByRole('heading', { level: 1, name: t('connect.title') })).toBeVisible();
        await expectMarkBesideName(page, 'connect');
        await expectIconsServed(page);
      });
    }
  });

  test.describe('with Basic auth', () => {
    const name = containerName('basicauth');
    let box: Container | undefined;
    test.beforeAll(async () => {
      box = await start(name, { APISIX_ADMIN_KEY: env.adminKey, BASIC_AUTH_USER: BASIC.username, BASIC_AUTH_PASSWORD: BASIC.password });
    });
    test.afterAll(() => stop(name));

    test('401 without credentials; with them the routes list loads', async ({ browser }: { browser: Browser }) => {
      expect((await fetch(`${box!.url}/`)).status).toBe(401);
      expect((await fetch(`${box!.url}/apisix/admin/routes`, { headers: { 'X-Apiaight-Request': '1' } })).status).toBe(401);
      expect((await fetch(`${box!.url}/healthz`)).status).toBe(200);
      const context = await browser.newContext({ httpCredentials: BASIC, viewport: { width: 1280, height: 800 } });
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(`${box!.url}/`);
        await expect(page.getByRole('main').getByRole('link', { name: 'api-v1', exact: true })).toBeVisible();
        await expectIconsServed(page);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    });
  });

  test.describe('with ALLOWED_HOSTS', () => {
    const name = containerName('allowedhosts');
    let box: Container | undefined;
    test.beforeAll(async () => {
      box = await start(name, { APISIX_ADMIN_KEY: env.adminKey, ALLOWED_HOSTS: 'apiaight.e2e.test' });
    });
    test.afterAll(() => stop(name));

    test('the name it lists is allowed as Host; another name is still refused', async () => {
      expect((await raw(box!, '/', { Host: 'apiaight.e2e.test' })).status).toBe(200);
      expect((await raw(box!, '/', { Host: `apiaight.e2e.test:${box!.port}` })).status).toBe(200);
      expect((await raw(box!, '/', { Host: 'other.e2e.test' })).status).toBe(403);
    });
  });

  // The app reaches the Admin API only through the dev SSH server (dev/sshd), which shares APISIX's
  // network: from the container, http://127.0.0.1:9180 is APISIX's own loopback, reachable no other way.
  test.describe('through an SSH tunnel', () => {
    test.skip(sshSkipped, 'E2E_SSH_HOST is empty');
    const hostKey = readFileSync(`${SSH_DIR}ssh_host_ed25519_key.pub`, 'utf8').trim();
    const tunnel = (extra: Record<string, string>) => ({
      APISIX_ADMIN_URL: 'http://127.0.0.1:9180',
      APISIX_ADMIN_KEY: env.adminKey,
      SSH_HOST: env.sshHost,
      SSH_USER: SSH.user,
      SSH_HOST_KEY: hostKey,
      ...extra,
    });

    test.describe('with a mounted key', () => {
      const name = containerName('sshkey');
      let box: Container | undefined;
      let dir: string | undefined;
      test.beforeAll(async () => {
        // The container's process is not the file's owner (UID 65532): a copy readable by everyone, so the
        // committed key's mode (0600 where ssh-keygen made it, 0644 in a checkout) does not matter.
        dir = mkdtempSync(join(tmpdir(), 'apiaight-e2e-ssh-'));
        const key = join(dir, 'ssh_key');
        copyFileSync(`${SSH_DIR}client_ed25519`, key);
        chmodSync(key, 0o444);
        chmodSync(dir, 0o755);
        box = await start(name, tunnel({ SSH_KEY_FILE: '/run/secrets/ssh_key' }), [`${key}:/run/secrets/ssh_key`]);
      });
      test.afterAll(() => {
        stop(name);
        if (dir) rmSync(dir, { recursive: true, force: true });
      });

      test('with a mounted key, the routes list loads and an edit is stored in APISIX', async ({ page }) => {
        const admin = new Admin();
        const id = `e2e-ssh-save-${uid()}`;
        await admin.put(`routes/${id}`, echoRoute(id, `${id}.e2e.test`));
        try {
          const stored = await admin.must(`routes/${id}`);
          await page.goto(`${box!.url}/#/routes`);
          await expect(page.getByRole('main').getByRole('link', { name: 'api-v1', exact: true })).toBeVisible();
          await page.goto(`${box!.url}/#/routes/${id}`);
          const main = page.getByRole('main');
          await expect(main.getByRole('heading', { level: 1, name: id })).toBeVisible();
          await unlock(page);
          await main.getByRole('textbox', { name: t('rt.general.desc') }).fill('saved through the tunnel');
          const write = await save(page);
          expect(write.status).toBeLessThan(300);
          expect(await admin.value(`routes/${id}`)).toEqual({ ...stored, desc: 'saved through the tunnel' });
        } finally {
          await admin.del(`routes/${id}`);
        }
      });
    });

    test.describe('with a password', () => {
      const name = containerName('sshpassword');
      let box: Container | undefined;
      test.beforeAll(async () => {
        box = await start(name, tunnel({ SSH_PASSWORD: SSH.password }));
      });
      test.afterAll(() => stop(name));

      test('with a password, the routes list loads', async ({ page }) => {
        await page.goto(`${box!.url}/#/routes`);
        await expect(page.getByRole('main').getByRole('link', { name: 'api-v1', exact: true })).toBeVisible();
      });
    });

    test.describe('with a wrong host key', () => {
      const name = containerName('sshwrongkey');
      let box: Container | undefined;
      test.beforeAll(async () => {
        box = await start(name, tunnel({ SSH_PASSWORD: SSH.password, SSH_HOST_KEY: strangerHostKey() }));
      });
      test.afterAll(() => stop(name));
      test.use({ allowConsole: /^502 GET .*\/apisix\/admin\// });

      test("a wrong host key: the app says APISIX can't be reached, with the server's sentence about the host key", async ({ page }) => {
        // The server runs although the tunnel is down.
        expect((await (await fetch(`${box!.url}/healthz`)).text()).trim()).toBe('ok');
        const answer = await fetch(`${box!.url}/apisix/admin/routes`, { headers: { 'X-Apiaight-Request': '1' } });
        expect(answer.status).toBe(502);
        expect(answer.headers.get('x-apiaight-refusal')).toBe('upstream');
        await page.goto(`${box!.url}/#/routes`);
        const alert = page.getByRole('alert').filter({ hasText: t('api.server.upstream') });
        await expect(alert.first()).toBeVisible();
        await expect(alert.first()).toContainText('does not match SSH_HOST_KEY');
      });
    });
  });
});
