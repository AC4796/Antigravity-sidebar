// Classify the latest reported model-request error, never inferred from quota %.
const URL_RE = /(?:https?|wss?|socks[45]h?):\/\/[^\s"'<>]+/gi;
const FILE_URI_RE = /file:\/\/[^\s"'<>]+/gi;
const SECRET_TOKEN_RE = /(?:-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{0,4096}?-----END [A-Z0-9 ]*PRIVATE KEY-----|(?:(?:proxy-)?authorization\s*[:=]\s*)?(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}|\bAIza[0-9A-Za-z_-]{33,}\b|\b(?:GOCSPX-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|ya29\.[A-Za-z0-9._-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b|(?:x-codeium-csrf-token|x-goog-api-key|x-api-key|x-auth-token|proxy-authorization|authorization|set-cookie|cookie|private[_-]?key|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|csrf[_-]?token|session[_-]?id|secret|password)\s*[:=]\s*[^\s&"',;]{4,})/gi;
const HOME_PATH_RE = /(?:[A-Za-z]:[\\/][Uu]sers[\\/][^\\/\s"'<>]+|(?:\/Users|\/home)\/[^/\s"'<>]+)/g;
export function redactSensitiveText(value = '') {
  if (!value) return '';
  let s;
  try { s = typeof value === 'string' ? value : String(value); } catch { return ''; }
  if (s.length > 16_384) s = s.slice(0, 16_384);
  return s.replace(URL_RE, '<API>').replace(FILE_URI_RE, '<FILE>').replace(SECRET_TOKEN_RE, '[REDACTED]').replace(HOME_PATH_RE, '~');
}
const WS_RE = /[\r\n\t]+/g;
const CTRL_BIDI_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g;
const CANCELED_RE = /\bcontext cancel(?:ed|led)\b|user cancel(?:led|ed)|cancel(?:led|ed) by user|request was aborted|AbortError/i;
const TIMEOUT_RE = /\b(?:deadline[ _]exceeded|(?:idle|request|connect(?:ion)?|i\/o) timeout|timed out|ETIMEDOUT|TimeoutError)\b/i;
const OVERFLOW_RE = /input token count(?:\s*\([^)]*\)|\s+[\d,]+)?\s+exceeds|context\s*(?:window|length|tokens?|limit|size|capacity)?.{0,35}(?:exceed|too long)|maximum context length|prompt exceeds maximum context length|prompt (?:is )?too long|max_tokens exceeded/i;
const LOCATION_RE = /user location is not supported|location is not supported for the api|region not supported|country,?\s*region,?\s*or\s*territory\s*not\s*supported|not available in your (?:country|region)/i;
const AUTH_RE = /UNAUTHENTICATED|PERMISSION_DENIED|\b401\b|\b403\b|invalid api key|credentials expired|permission denied/i;
const UNAVAILABLE_RE = /UNAVAILABLE|\b50[0234]\b|Internal Server Error|server overloaded|high demand|Bad Gateway|Service Unavailable/i;
const NETWORK_RE = /\bEOF\b|ECONNRESET|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|proxyconnect|TLS handshake|ERR_HTTP2_PROTOCOL_ERROR|connection reset|connection refused|socket hang up|fetch failed|NetworkError/i;
const QUOTA_RE = /quota\s*(?:exceeded|reached|limit|exhausted)|out\s+of\s+quota|exhausted.*(?:capacity|quota)|resource_exhausted.*(?:quota|capacity|billing)|free\s+tier\s+quota|daily\s+quota|weekly\s+quota/i;
const RATE_LIMIT_RE = /rate\s*limit|too\s+many\s+requests|\b429\b|RateLimitError|RESOURCE_EXHAUSTED.*rate/i;
const RETRY_WAIT_RE = /(?:retry(?:\s+(?:in|after)|-after)|wait)\s*[:=]?\s*([\d.]+)\s*(ms|milliseconds?|s|sec|seconds?|m|min|minutes?|h|hrs?|hours?)?/i;
const MS_UNIT_RE = /^ms|milli/i;
const MIN_UNIT_RE = /^m(?:in|inutes?)?$/i;
const HR_UNIT_RE = /^h(?:rs?|ours?)?$/i;
const NONE_ERROR = Object.freeze({ kind: 'none', diagnostic: '', retryAfterSec: null });
function dropLoneHigh(s) {
  if (!s) return s;
  const c = s.charCodeAt(s.length - 1);
  return (c >= 0xD800 && c <= 0xDBFF) ? s.slice(0, -1).trimEnd() : s;
}

function parseRetrySec(text) {
  const wait = RETRY_WAIT_RE.exec(text);
  if (!wait) return null;
  const rawNum = Number(wait[1]);
  if (!Number.isFinite(rawNum) || rawNum <= 0) return null;
  const unit = wait[2] || '';
  const sec = MS_UNIT_RE.test(unit) ? Math.ceil(rawNum / 1000)
    : HR_UNIT_RE.test(unit) ? Math.ceil(rawNum * 3600)
    : MIN_UNIT_RE.test(unit) ? Math.ceil(rawNum * 60)
    : Math.ceil(rawNum);
  return Math.min(86400, sec);
}

const ERR_CLASSIFY_CACHE = new Map();
let lastErrKey = null;
function rememberErrClass(key, res) {
  const frozen = Object.freeze(res);
  if (ERR_CLASSIFY_CACHE.size >= 16) ERR_CLASSIFY_CACHE.delete(ERR_CLASSIFY_CACHE.keys().next().value);
  ERR_CLASSIFY_CACHE.set(key, frozen);
  lastErrKey = key;
  return frozen;
}

export function classifyRequestError(value = '') {
  if (!value) return NONE_ERROR;
  let rawStr;
  try { rawStr = typeof value === 'string' ? value : String(value); } catch { return NONE_ERROR; }
  const text = (rawStr.length > 4096 ? rawStr.slice(0, 4096) : rawStr).trim();
  if (!text) return NONE_ERROR;
  const diagSrc = text.length > 2048 ? text.slice(0, 2048) : text;
  const cached = ERR_CLASSIFY_CACHE.get(diagSrc);
  if (cached) {
    if (ERR_CLASSIFY_CACHE.size > 1 && lastErrKey !== diagSrc) { ERR_CLASSIFY_CACHE.delete(diagSrc); ERR_CLASSIFY_CACHE.set(diagSrc, cached); lastErrKey = diagSrc; }
    return cached;
  }
  const rawDiag = redactSensitiveText(diagSrc).replace(CTRL_BIDI_RE, '').replace(WS_RE, ' ').slice(0, 400).trimEnd();
  const diagnostic = dropLoneHigh(rawDiag);
  if (CANCELED_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'canceled', diagnostic, retryAfterSec: null });
  if (TIMEOUT_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'request_timeout', diagnostic, retryAfterSec: null });
  if (OVERFLOW_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'context_overflow', diagnostic, retryAfterSec: null });
  if (LOCATION_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'location_unsupported', diagnostic, retryAfterSec: null });
  if (AUTH_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'auth_error', diagnostic, retryAfterSec: null });
  if (UNAVAILABLE_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'service_unavailable', diagnostic, retryAfterSec: parseRetrySec(diagSrc) });
  if (NETWORK_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'network_error', diagnostic, retryAfterSec: null });
  if (QUOTA_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'quota_exhausted', diagnostic, retryAfterSec: parseRetrySec(diagSrc) });
  if (RATE_LIMIT_RE.test(diagSrc)) return rememberErrClass(diagSrc, { kind: 'rate_limited', diagnostic, retryAfterSec: parseRetrySec(diagSrc) });
  return rememberErrClass(diagSrc, { kind: 'unknown', diagnostic, retryAfterSec: null });
}

export const ERROR_SHORT_LABELS = Object.freeze({
  quota_exhausted: '額度已耗盡',
  rate_limited: '觸發限流 (429)',
  request_timeout: '請求逾時',
  network_error: '網路連線中斷',
  auth_error: '驗證異常',
  service_unavailable: '服務暫時忙碌',
  context_overflow: '上下文超出上限',
  location_unsupported: '地區不支援 (400)',
  unknown: '請求失敗',
});

const PRINTABLE_ERR_RE = /[A-Za-z0-9\u4e00-\u9fff]{3,}/;
const CTRL_BAD_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const EMPTY_ERR_LIST = Object.freeze([]);
const isReadableErrText = s => !!s && !s.includes('\ufffd') && !CTRL_BAD_RE.test(s) && PRINTABLE_ERR_RE.test(s);
export function extractStepErrorText(buf, depth = 0, out = null) {
  const d = typeof depth === 'number' && Number.isFinite(depth) ? Math.trunc(depth) : -1;
  const outArr = Array.isArray(out) ? out : null;
  if (!buf || !(buf instanceof Uint8Array) || !buf.length || (d === 0 && buf.length > 65_536) || d < 0 || d > 4 || (outArr && outArr.length >= 12)) return d === 0 ? '' : (outArr || EMPTY_ERR_LIST);
  const list = outArr || [];
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let validPb = false;
  let fields = 0;
  for (let i = 0, n = b.length; i < n;) {
    if (++fields > 4096) break;
    let tag = 0, shift = 0, byte = 0;
    while (i < n && shift <= 28) {
      byte = b[i++];
      tag |= (byte & 0x7f) << shift;
      if (byte < 0x80) break;
      shift += 7;
    }
    if (byte >= 0x80) { validPb = false; break; }
    const fn = tag >>> 3;
    const wt = tag & 7;
    if (fn <= 0 || fn > 4096) { validPb = false; break; }
    if (wt === 0) {
      let ok = false;
      for (let k = 0; k < 10 && i < n; k++) { if (b[i++] < 0x80) { ok = true; break; } }
      if (!ok) { validPb = false; break; }
      validPb = true;
    } else if (wt === 1) {
      if (i + 8 > n) { validPb = false; break; }
      i += 8;
      validPb = true;
    } else if (wt === 5) {
      if (i + 4 > n) { validPb = false; break; }
      i += 4;
      validPb = true;
    } else if (wt === 2) {
      let len = 0, lshift = 0, lbyte = 0x80;
      while (i < n && lshift <= 28) {
        lbyte = b[i++];
        len |= (lbyte & 0x7f) << lshift;
        if (lbyte < 0x80) break;
        lshift += 7;
      }
      if (lbyte >= 0x80 || len < 0 || i + len > n) { validPb = false; break; }
      const start = i;
      i += len;
      validPb = true;
      if (len > 0) {
        const slice = b.subarray(start, i);
        const before = list.length;
        if (d < 4) extractStepErrorText(slice, d + 1, list);
        if (list.length === before && len >= 6 && len <= 4096) {
          const txt = slice.toString('utf8').trim();
          if (isReadableErrText(txt) && !list.includes(txt)) list.push(txt);
        }
        if (list.length >= 12) break;
      }
    } else {
      validPb = false;
      break;
    }
  }
  if (d === 0) {
    if (list.length) return dropLoneHigh(list.join(' ').slice(0, 2048).trimEnd());
    if (!validPb && b.length >= 6 && b.length <= 4096) {
      const raw = b.toString('utf8').trim();
      if (isReadableErrText(raw)) return dropLoneHigh(raw.slice(0, 2048).trimEnd());
    }
    return '';
  }
  return list;
}
