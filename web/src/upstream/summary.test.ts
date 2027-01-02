import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { healthySummary, passiveHealthySummary, passiveUnhealthySummary, probeSummary, unhealthySummary } from './hcSummary';
import { balancingSummary, connectionSummary, healthSummary, nodesSummary, tlsSummary } from './summary';

const BOTH = { healthy: {}, unhealthy: {} };

describe('section summaries', () => {
  it('nodes: the count and the first addresses, or the discovery service', () => {
    expect(nodesSummary({ nodes: [] })).toBe(t('up.sum.noNodes'));
    expect(nodesSummary({ nodes: [{ host: 'a', port: 1, weight: 1 }] })).toBe('1 node: a:1');
    expect(nodesSummary({ nodes: { 'a:1': 1, 'b:2': 1, 'c:3': 1, 'd:4': 1 } })).toBe('4 nodes: a:1, b:2, c:3 +1');
    expect(nodesSummary({ discovery_type: 'consul', service_name: 'web' })).toBe('consul discovery: web');
  });

  it('balancing: the algorithm, its key and slow start', () => {
    expect(balancingSummary({})).toBe('Round robin');
    expect(balancingSummary({ type: 'chash', hash_on: 'header', key: 'X-User' })).toBe('Consistent hash on header X-User');
    expect(balancingSummary({ type: 'chash', key: 'remote_addr' })).toBe('Consistent hash on vars remote_addr');
    expect(balancingSummary({ type: 'roundrobin', warm_up_conf: { slow_start_time_seconds: 30 } })).toBe('Round robin, slow start 30s');
    expect(balancingSummary({ type: 'weird' })).toBe('weird');
  });

  it('health checks: off, or what is probed', () => {
    expect(healthSummary({})).toBe(t('ui.off'));
    expect(healthSummary({ checks: { active: BOTH } })).toBe('Active: HTTP GET /');
    expect(healthSummary({ checks: { active: { type: 'tcp', ...BOTH }, passive: BOTH } })).toBe('Active: TCP; passive');
    expect(healthSummary({ checks: { active: { type: 'https', http_method: 'HEAD', http_path: '/ready', ...BOTH } } })).toBe('Active: HTTPS HEAD /ready');
  });

  // APISIX probes, and counts, only in a part that is stored (checkParts.ts).
  it('health checks that lack a part: what does not run', () => {
    expect(healthSummary({ checks: { active: { http_path: '/h' } } })).toBe('Active: HTTP GET /h (no node is probed)');
    expect(healthSummary({ checks: { active: { type: 'tcp', healthy: {} } } })).toBe('Active: TCP (nodes that are down are not probed)');
    expect(healthSummary({ checks: { active: BOTH, passive: { unhealthy: { http_failures: 3 } } } })).toBe('Active: HTTP GET /; passive (good responses are not counted)');
    expect(healthSummary({ checks: { active: {}, passive: {} } })).toBe('Active: HTTP GET / (no node is probed); passive (responses are not counted)');
    expect(healthSummary({ checks: { active: { concurrency: -1, ...BOTH } } })).toBe(`Active: HTTP GET / (${t('up.hc.gap.active.range')})`);
    expect(healthSummary({ checks: { active: [], passive: [] } })).toBe('Active: HTTP GET / (no node is probed); passive (responses are not counted)');
    expect(healthSummary({ scheme: 'kafka', checks: { active: BOTH, passive: BOTH } })).toBe(`Active: HTTP GET / (${t('up.hc.gap.active.kafka')}); passive`);
    expect(healthSummary({ scheme: 'tcp', checks: { active: BOTH, passive: {} } })).toBe('Active: HTTP GET /; passive');
    expect(healthSummary({ checks: { active: {}, passive: {} } }, 'stream')).toBe('Active: HTTP GET / (no node is probed); passive');
  });

  it('connection: what is set', () => {
    expect(connectionSummary({})).toBe(t('up.sum.defaults'));
    expect(connectionSummary({ scheme: 'https', timeout: { connect: 3, send: 10, read: 10 }, retries: 1, pass_host: 'node' })).toBe(
      'https, timeouts 3/10/10s, 1 retry, pass host: node',
    );
    expect(connectionSummary({ retries: 0, keepalive_pool: { size: 8 } })).toBe('0 retries, keepalive pool');
    expect(connectionSummary({ retries: 2, retry_timeout: 1.5 })).toBe('2 retries, retry timeout 1.5s');
    // 0 is no limit, as when it is not set (apisix/balancer.lua 229).
    expect(connectionSummary({ retry_timeout: 0 })).toBe(t('up.sum.defaults'));
  });

  it('TLS: the client certificate and verification', () => {
    expect(tlsSummary({})).toBe(t('up.sum.tlsNone'));
    expect(tlsSummary({ tls: { client_cert: 'C', client_key: 'K', verify: true } })).toBe('inline client certificate, verify');
    expect(tlsSummary({ tls: { client_cert_id: 'c1', verify: false, ca_certs: ['A'] } })).toBe("client certificate c1, don't verify, 1 CA certificate");
  });
});

// Task 16b item 159: a closed section's summary names only what its open fields show for the protocol.
describe('health-check section summaries follow the protocol', () => {
  const HTTP_ALL = {
    http_method: 'POST',
    http_path: '/h',
    https_verify_certificate: false,
    http_req_body: 'x',
    req_headers: ['A: b'],
    healthy: { interval: 2, http_statuses: [200] },
    unhealthy: { http_failures: 3, tcp_failures: 4, http_statuses: [500] },
  };

  it('an active tcp probe: no method, path, body, headers, statuses, HTTP failures or certificate check', () => {
    const tcp = { type: 'tcp', ...HTTP_ALL };
    expect(probeSummary(tcp)).toBe('tcp');
    expect(healthySummary(tcp)).toBe(t('up.hc.sum.every', { n: 2 }));
    expect(unhealthySummary(tcp)).toBe(t('up.hc.sum.tcpFailures', { n: 4 }));
  });

  it('a count of one is in the singular', () => {
    const one = { healthy: { successes: 1 }, unhealthy: { http_failures: 1, tcp_failures: 1, timeouts: 1 } };
    expect(probeSummary({ req_headers: ['A: b'] })).toBe('1 request header');
    expect(probeSummary({ req_headers: ['A: b', 'C: d'] })).toBe('2 request headers');
    for (const healthy of [healthySummary(one), passiveHealthySummary(one)]) expect(healthy).toBe('1 success');
    for (const unhealthy of [unhealthySummary(one), passiveUnhealthySummary(one)]) expect(unhealthy).toBe('1 HTTP failure · 1 TCP failure · 1 timeout');
    expect(healthySummary({ healthy: { interval: 1, successes: 2 } })).toBe('every 1 s · 2 successes');
  });

  // Fix round 1, F5: passive statuses and HTTP failures count on HTTP routes whatever the type, and the section shows them.
  it('passive tcp: the statuses and HTTP failures, as the open section shows them', () => {
    const tcp = { type: 'tcp', ...HTTP_ALL };
    expect(passiveHealthySummary(tcp)).toBe(t('up.hc.sum.statuses', { list: '200' }));
    expect(passiveUnhealthySummary(tcp)).toBe(
      [t('up.hc.sum.httpFailures', { n: 3 }), t('up.hc.sum.tcpFailures', { n: 4 }), t('up.hc.sum.statuses', { list: '500' })].join(' · '),
    );
  });

  it('http (or none set): the HTTP parts, without the certificate check, which only https reads', () => {
    for (const type of ['http', undefined]) {
      const probe = probeSummary({ type, ...HTTP_ALL });
      expect(probe).toContain('POST');
      expect(probe).toContain(t('up.hc.sum.body'));
      expect(probe).not.toContain(t('up.hc.sum.noVerify'));
      expect(unhealthySummary({ type, ...HTTP_ALL })).toContain(t('up.hc.sum.httpFailures', { n: 3 }));
    }
    expect(probeSummary({ type: 'https', ...HTTP_ALL })).toContain(t('up.hc.sum.noVerify'));
  });
});
