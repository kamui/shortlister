import { createHash, createPublicKey } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureFor, HOSTS, popoverHtml, renderFixture } from './fixtures/pages';

export interface PopoverRequest {
  host: string;
  asin: string;
  /** Whether the request carried a session cookie that a fixture page set. */
  cookie: boolean;
}

export interface FixtureServer {
  port: number;
  /** Base64 SHA-256 of the certificate's public key, for Chromium's `--ignore-certificate-errors-spki-list`. */
  spki: string;
  popovers: PopoverRequest[];
  /** The status the popover endpoint answers with; 503 makes Amazon look rate-limited. */
  popoverStatus: number;
  reset(): void;
  stop(): void;
}

const SESSION_COOKIE = 'session-id';

/** Amazon's hosts are HSTS-preloaded, so the server needs TLS; the certificate lives only for this run. */
function selfSignedCertificate(): { cert: string; key: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sifter-e2e-'));
  try {
    const result = Bun.spawnSync(
      [
        'openssl',
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=sifter-e2e',
        '-addext',
        `subjectAltName=${HOSTS.map((host) => `DNS:${host}`).join(',')}`,
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
      ],
      { stderr: 'pipe' },
    );
    if (!result.success) throw new Error(`openssl failed: ${result.stderr.toString()}`);
    return { cert: readFileSync(join(dir, 'cert.pem'), 'utf8'), key: readFileSync(join(dir, 'key.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function startFixtureServer(): FixtureServer {
  const issued = new Set<string>();
  const state = { popovers: [] as PopoverRequest[], popoverStatus: 200 };
  const tls = selfSignedCertificate();
  const spki = createHash('sha256')
    .update(createPublicKey(tls.cert).export({ type: 'spki', format: 'der' }))
    .digest('base64');

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    tls,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname.includes('/review/widgets/average-customer-review/popover')) {
        const asin = url.searchParams.get('asin') ?? '';
        const token = /(?:^|;\s*)session-id=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1];
        state.popovers.push({ host: url.hostname, asin, cookie: token !== undefined && issued.has(token) });
        if (state.popoverStatus !== 200) return new Response('Service Unavailable', { status: state.popoverStatus });
        return html(popoverHtml(asin));
      }
      if (url.pathname === '/favicon.ico') return new Response(null, { status: 204 });
      const fixture = url.pathname === '/s' ? fixtureFor(url) : null;
      if (!fixture) return new Response('Not found', { status: 404 });
      const token = crypto.randomUUID();
      issued.add(token);
      // Lax keeps the cookie off cross-site subresource requests, so it only arrives when the popover fetch counts as the page's own.
      return html(renderFixture(fixture, url.searchParams.get('k') ?? ''), {
        'set-cookie': `${SESSION_COOKIE}=${token}; Path=/; Secure; SameSite=Lax`,
      });
    },
  });

  return {
    port: server.port!,
    spki,
    get popovers() {
      return state.popovers;
    },
    get popoverStatus() {
      return state.popoverStatus;
    },
    set popoverStatus(status) {
      state.popoverStatus = status;
    },
    reset() {
      state.popovers = [];
      state.popoverStatus = 200;
    },
    stop() {
      void server.stop(true);
    },
  };
}

function html(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}
