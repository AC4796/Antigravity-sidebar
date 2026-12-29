import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

// Ports the Fetch standard refuses to connect to. undici rejects them with
// "bad port" before any socket opens, yet the local language server gets
// random ports that can land on this list (e.g. 4045).
const BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104,
  109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515,
  526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049,
  3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

const NO_BODY_STATUSES = new Set([204, 205, 304]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_LOOPBACK_BYTES = 16 * 1024 * 1024;
const EMPTY_INIT = Object.freeze({});
const SAFE_REDIRECT_INIT = Object.freeze({ redirect: 'error' });
export const isBadPort = port => (typeof port === 'number' ? BAD_PORTS.has(port) : typeof port === 'string' && port.length <= 16 && port.trim() !== '' && BAD_PORTS.has(Number(port)));
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const isLoopbackHost = host => typeof host === 'string' && LOOPBACK_HOSTS.has(host.toLowerCase());

// Same contract as the subset of fetch() used for local services, but safe on
// blocked ports. Other ports keep using the global fetch unchanged.
const URL_PORT_RE = /^https?:\/\/(?:\[[^\]]+\]|[^/:?#]+):(\d+)(?:[/?#]|$)/i;
const SAFE_METHOD_RE = /^[A-Z]{1,16}$/;

export function loopbackFetch(input, init = EMPTY_INIT) {
  let url;
  if (input instanceof URL) {
    url = input;
  } else {
    const reqUrl = input && typeof input === 'object' && typeof input.url === 'string' ? input.url : null;
    let rawUrl;
    try { rawUrl = typeof input === 'string' ? input : (reqUrl ?? String(input)); } catch { return Promise.reject(new TypeError('Invalid loopback URL')); }
    try { url = new URL(rawUrl); } catch { return Promise.reject(new TypeError('Invalid loopback URL')); }
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || !isLoopbackHost(url.hostname)) {
    return Promise.reject(new TypeError('Blocked non-loopback or credentialed URL (SSRF guard)'));
  }
  if (!init || typeof init !== 'object') init = EMPTY_INIT;
  if (init.method !== undefined) {
    const mStr = typeof init.method === 'string' && init.method.length <= 32 ? init.method.trim().toUpperCase() : '';
    if (!SAFE_METHOD_RE.test(mStr)) return Promise.reject(new TypeError('fetch failed', { cause: new TypeError('Invalid HTTP method') }));
    if (mStr !== init.method) init = { ...init, method: mStr };
  }
  if (init === EMPTY_INIT) init = SAFE_REDIRECT_INIT;
  else if (init.redirect !== 'manual' && init.redirect !== 'error') init = { ...init, redirect: 'error' };
  if (!(input instanceof Request)) input = url.href;
  const m = URL_PORT_RE.exec(url.href);
  if (!m || !isBadPort(m[1])) return fetch(input, init);
  const { signal } = init;
  const abortErr = () => signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  if (signal?.aborted) return Promise.reject(abortErr());
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      reject(signal?.aborted ? abortErr() : new TypeError('fetch failed', { cause: error }));
    };
    let req;
    try {
      const method = init.method ? String(init.method).toUpperCase() : 'GET';
      const rawHeaders = init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers;
      const headers = Array.isArray(rawHeaders) ? Object.fromEntries(rawHeaders) : rawHeaders;
      const requester = url.protocol === 'https:' ? httpsRequest : httpRequest;
      req = requester(url, { method, headers, signal }, res => {
      const status = res.statusCode;
      if (REDIRECT_STATUSES.has(status) && init.redirect === 'error') {
        res.destroy();
        req.destroy();
        return fail(new Error('unexpected redirect'));
      }
      const discardBody = method === 'HEAD' || NO_BODY_STATUSES.has(status);
      const chunks = discardBody ? null : [];
      let totalBytes = 0;
      if (discardBody) res.resume();
      else res.on('data', chunk => {
        totalBytes += chunk.length;
        if (totalBytes > MAX_LOOPBACK_BYTES) {
          res.destroy();
          req.destroy();
          fail(new Error('response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('error', fail);
      res.on('end', () => {
        if (settled) return;
        try {
          const resp = new Response(discardBody || chunks.length === 0 ? null : (chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes)), { status, headers: res.headers });
          settled = true;
          resolve(resp);
        } catch (err) { fail(err); }
      });
    });
      req.on('error', fail);
      req.end(ArrayBuffer.isView(init.body) && !(init.body instanceof Uint8Array) ? Buffer.from(init.body.buffer, init.body.byteOffset, init.body.byteLength) : init.body instanceof ArrayBuffer ? Buffer.from(init.body) : init.body);
    } catch (err) {
      try { req?.destroy?.(); } catch {}
      fail(err);
    }
  });
}
