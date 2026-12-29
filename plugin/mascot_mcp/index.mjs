#!/usr/bin/env node
/**
 * 哈基米 / 薰兒搭檔 MCP Server (zero-dependency JSON-RPC 2.0 over stdio)
 * Tools:
 *   - mascot_say: 讓桌面寵物（薰兒／貓貓）或外部橋接（茯笙）立即彈出播報氣泡
 *   - get_quota_summary: 讀取目前本機監測的上下文、模型額度（5 小時／每週）與重置倒數
 */
import { randomBytes } from 'node:crypto';
import { closeSync, constants as fsConstants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SERVER_INFO = Object.freeze({ name: 'mascot-companion', version: '1.0.925' });
const PROTOCOL_VERSION = '2024-11-05';
const VALID_TONES = new Set(['normal', 'warn', 'error']);

const UNC_PATH_RE = /^(?:[\\/]{2}|file:\/\/)/i;
const HOME_PATH_RE = /(?:[A-Za-z]:[\\/][Uu]sers[\\/][^\\/\s"'<>]+|(?:\/Users|\/home)\/[^\/\s"'<>]+)/g;
const redactMcpErr = s => String(s || 'IO 錯誤').slice(0, 256).replace(CTRL_BIDI_RE, ' ').replace(HOME_PATH_RE, '~');

export function resolveConfigRoot(argv = process.argv.slice(2), env = process.env) {
  if (Array.isArray(argv)) for (const arg of argv) {
    if (typeof arg === 'string' && arg.startsWith('--config-dir=')) {
      const v = arg.slice('--config-dir='.length).trim();
      if (v && !v.includes('\0') && !UNC_PATH_RE.test(v)) return resolve(v);
    }
  }
  const envDir = typeof env?.AGY_SIDEBAR_CONFIG_DIR === 'string' ? env.AGY_SIDEBAR_CONFIG_DIR.trim() : '';
  if (envDir && !envDir.includes('\0') && !UNC_PATH_RE.test(envDir)) {
    return resolve(envDir);
  }
  return join(homedir(), '.gemini', 'config', 'agy-sidebar');
}

const WRITE_UTF8_OPTS = Object.freeze({ encoding: 'utf8', mode: 0o600 });
const LSTAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });
const O_NOFOLLOW = fsConstants.O_NOFOLLOW || 0;
const O_RDONLY_NF = fsConstants.O_RDONLY | O_NOFOLLOW;
const O_WRITE_EXCL_NF = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW;
const O_WRITE_TRUNC_NF = fsConstants.O_WRONLY | fsConstants.O_TRUNC | O_NOFOLLOW;
const MAX_STATE_BYTES = 262_144;
let mcpWriteSeq = 0;
function atomicWriteJson(filePath, obj) {
  if (typeof filePath !== 'string' || filePath.length > 2048 || !filePath.trim() || filePath.includes('\0') || UNC_PATH_RE.test(filePath.trim())) {
    throw Object.assign(new Error('拒絕不安全或 UNC 路徑'), { code: 'EACCES' });
  }
  const text = JSON.stringify(obj);
  if (Buffer.byteLength(text, 'utf8') > MAX_STATE_BYTES) {
    throw Object.assign(new Error('寫入負載超過 256 KiB 上限'), { code: 'EFBIG' });
  }
  const dir = dirname(filePath);
  const preDir = lstatSync(dir, LSTAT_NO_THROW);
  if (preDir?.isSymbolicLink()) {
    throw Object.assign(new Error('拒絕寫入符號連結目錄'), { code: 'ELOOP' });
  }
  if (!preDir) mkdirSync(dir, { recursive: true });
  const postDir = lstatSync(dir, LSTAT_NO_THROW);
  if (postDir?.isSymbolicLink()) {
    throw Object.assign(new Error('拒絕寫入符號連結目錄'), { code: 'ELOOP' });
  }
  mcpWriteSeq = (mcpWriteSeq + 1) & 0x7fffffff;
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${mcpWriteSeq}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const fd = openSync(tmp, O_WRITE_EXCL_NF, 0o600);
    try { writeFileSync(fd, text, 'utf8'); } finally { try { closeSync(fd); } catch {} }
    try {
      renameSync(tmp, filePath);
    } catch (err) {
      if (err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') {
        const existing = lstatSync(filePath, LSTAT_NO_THROW);
        if (existing?.isSymbolicLink()) {
          const symErr = new Error('拒絕覆寫符號連結目標');
          symErr.code = 'ELOOP';
          throw symErr;
        }
        if (existing && !existing.isFile()) {
          const nonFileErr = new Error('拒絕覆寫非常規檔案目標');
          nonFileErr.code = 'EINVAL';
          throw nonFileErr;
        }
        const tfd = openSync(filePath, O_WRITE_TRUNC_NF, 0o600);
        try { writeFileSync(tfd, text, WRITE_UTF8_OPTS); } finally { try { closeSync(tfd); } catch {} }
        try { rmSync(tmp, { force: true }); } catch {}
      } else {
        throw err;
      }
    }
  } catch (err) {
    try { rmSync(tmp, { force: true }); } catch {}
    throw err;
  }
}

function readJsonSafe(filePath) {
  if (typeof filePath !== 'string' || filePath.length > 2048 || !filePath.trim() || filePath.includes('\0') || UNC_PATH_RE.test(filePath.trim())) return null;
  let fd = -1;
  try {
    const preDir = lstatSync(dirname(filePath), LSTAT_NO_THROW);
    if (preDir?.isSymbolicLink()) return null;
    const pre = lstatSync(filePath, LSTAT_NO_THROW);
    if (!pre || pre.isSymbolicLink() || !pre.isFile() || pre.size > MAX_STATE_BYTES) return null;
    fd = openSync(filePath, O_RDONLY_NF);
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_STATE_BYTES) return null;
    const raw = readFileSync(fd, 'utf8');
    return JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw);
  } catch {
    return null;
  } finally {
    if (fd >= 0) try { closeSync(fd); } catch {}
  }
}

const TOOLS = [
  {
    name: 'mascot_say',
    description: '讓哈基米桌面寵物（薰兒／貓貓）立即彈出搭檔播報氣泡，可選提示音與色調（normal/warn/error）。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '氣泡標題（預設「搭檔播報」，最多 24 字）' },
        text: { type: 'string', description: '要播報的訊息內容（必填，最多 180 字）' },
        tone: { type: 'string', enum: ['normal', 'warn', 'error'], description: '氣泡色調（預設 normal）' },
        sound: { type: 'boolean', description: '是否播放輕提示音（預設 true）' },
      },
      required: ['text'],
    },
  },
  {
    name: 'get_quota_summary',
    description: '讀取 Antigravity 本機側邊欄即時監測的目前模型、上下文占用與五小時／每週額度摘要。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

const CTRL_BIDI_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g;
const WS_RE = /\s+/g;
function cleanStr(v, maxLen) {
  if (typeof v !== 'string') return '';
  const cap = maxLen * 8;
  const raw = v.length > cap ? v.slice(0, cap) : v;
  let s = raw.replace(CTRL_BIDI_RE, ' ').replace(WS_RE, ' ').trim();
  if (s.length > maxLen) {
    const last = s.charCodeAt(maxLen - 1);
    s = s.slice(0, (last >= 0xD800 && last <= 0xDBFF) ? maxLen - 1 : maxLen).trimEnd();
  }
  return s;
}

export function handleToolCall(name, args, configRoot) {
  if (typeof configRoot !== 'string' || configRoot.length > 1024 || !configRoot.trim() || configRoot.includes('\0') || UNC_PATH_RE.test(configRoot.trim())) {
    return { isError: true, content: [{ type: 'text', text: '無效的設定目錄路徑。' }] };
  }
  configRoot = configRoot.trim();
  if (lstatSync(configRoot, LSTAT_NO_THROW)?.isSymbolicLink()) {
    return { isError: true, content: [{ type: 'text', text: '拒絕存取符號連結設定目錄。' }] };
  }
  if (name === 'mascot_say') {
    const text = cleanStr(args?.text, 180);
    if (!text) return { isError: true, content: [{ type: 'text', text: '缺少必填參數 text。' }] };
    const title = cleanStr(args?.title ?? args?.tag, 24) || '搭檔播報';
    const tone = VALID_TONES.has(args?.tone) ? args.tone : 'normal';
    const sound = args?.sound !== false;
    const id = `mcp-${Date.now()}-${randomBytes(4).toString('hex')}`;
    const sayPath = join(configRoot, 'mascot', 'mcp-say.json');
    try {
      atomicWriteJson(sayPath, { id, tag: title, text, tone, sound, ts: Date.now() });
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: `寫入搭檔播報失敗：${redactMcpErr(err?.message)}` }] };
    }
    return {
      content: [{ type: 'text', text: `已送出搭檔播報（${title}）：${text}` }],
    };
  }
  if (name === 'get_quota_summary') {
    const petState = readJsonSafe(join(configRoot, 'pet-state.json'));
    const quotaExport = readJsonSafe(join(configRoot, 'quota-export.json'));
    if (!petState && !quotaExport) {
      return {
        content: [{ type: 'text', text: '目前尚未偵測到本機側邊欄狀態快取，請先開啟 Antigravity 側邊欄。' }],
      };
    }
    const exportUpdatedAt = Array.isArray(quotaExport?.providers) && Number.isFinite(quotaExport.providers[0]?.updated_at)
      ? quotaExport.providers[0].updated_at * 1000
      : null;
    const summary = {
      updatedAt: petState?.updatedAt || exportUpdatedAt || null,
      modelName: petState?.modelName || '',
      theme: petState?.theme || '',
      turnState: petState?.turnState || 'idle',
      contextPct: petState?.contextPct ?? null,
      compactionCount: petState?.compactionCount ?? 0,
      minQuotaPct: petState?.minQuotaPct ?? null,
      lowQuota: Boolean(petState?.lowQuota),
      miniBadge: petState?.miniBadge || '',
      quotaLine: petState?.quotaLine || '',
      contextLine: petState?.contextLine || '',
      errorLine: petState?.errorLine || undefined,
      flowCredits: (typeof petState?.flowCredits === 'number' && petState.flowCredits >= 0) ? petState.flowCredits : undefined,
      flowActiveJobs: (typeof petState?.flowActiveJobs === 'number' && petState.flowActiveJobs > 0) ? petState.flowActiveJobs : undefined,
      providers: Array.isArray(quotaExport?.providers) ? quotaExport.providers : undefined,
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
    };
  }
  return { isError: true, content: [{ type: 'text', text: `未知工具：${cleanStr(typeof name === 'string' ? name : '', 64)}` }] };
}

export function handleRpcMessage(msg, configRoot) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  const { id, method, params } = msg;
  const hasId = (typeof id === 'string' && id.length <= 256) || (typeof id === 'number' && Number.isFinite(id));
  if (method === 'initialize') {
    return hasId ? {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    } : null;
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'ping') return hasId ? { jsonrpc: '2.0', id, result: {} } : null;
  if (method === 'tools/list') return hasId ? { jsonrpc: '2.0', id, result: { tools: TOOLS } } : null;
  if (method === 'tools/call') {
    const toolArgs = (params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)) ? params.arguments : {};
    const res = handleToolCall(params?.name, toolArgs, configRoot);
    return hasId ? { jsonrpc: '2.0', id, result: res } : null;
  }
  return hasId ? {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${cleanStr(typeof method === 'string' ? method : '', 64)}` },
  } : null;
}

const HEADER_SEP = Buffer.from('\r\n\r\n', 'ascii');
const HEADER_CL_RE = /(?:^|\r\n)content-length:\s*(\d+)/i;
const MAX_FRAME_BYTES = 1_048_576;
const MAX_BUFFER_BYTES = 2_097_152;
const MAX_HEADER_BYTES = 8_192;
const MAX_BATCH_MESSAGES = 256;

export function extractStdioMessages(buf) {
  if (!Buffer.isBuffer(buf)) buf = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : Buffer.alloc(0);
  const messages = [];
  let framed = false;
  while (buf.length > 0 && messages.length < MAX_BATCH_MESSAGES) {
    let start = 0;
    while (start < buf.length && (buf[start] === 0x20 || buf[start] === 0x09 || buf[start] === 0x0d || buf[start] === 0x0a)) start++;
    if (start > 0) buf = buf.subarray(start);
    if (buf.length === 0) break;
    if (buf[0] !== 0x7b && buf[0] !== 0x5b) {
      const sep = buf.indexOf(HEADER_SEP);
      if (sep >= 0 && sep <= MAX_HEADER_BYTES) {
        const header = buf.subarray(0, sep).toString('ascii');
        const m = HEADER_CL_RE.exec(header);
        if (m) {
          framed = true;
          const len = Number(m[1]);
          const bodyStart = sep + 4;
          if (!Number.isSafeInteger(len) || len < 0 || len > MAX_FRAME_BYTES) {
            buf = buf.subarray(bodyStart);
            continue;
          }
          if (buf.length - bodyStart < len) break;
          const body = buf.subarray(bodyStart, bodyStart + len).toString('utf8');
          buf = buf.subarray(bodyStart + len);
          messages.push(body);
          continue;
        }
      } else if (sep < 0 && buf.length <= MAX_HEADER_BYTES && /^content-/i.test(buf.subarray(0, Math.min(buf.length, 32)).toString('ascii'))) {
        break;
      }
    }
    const nl = buf.indexOf(0x0a);
    if (nl < 0) {
      if (buf.length > MAX_BUFFER_BYTES) buf = Buffer.alloc(0);
      break;
    }
    const line = nl <= MAX_FRAME_BYTES ? buf.subarray(0, nl).toString('utf8').trim() : '';
    buf = buf.subarray(nl + 1);
    if (line) messages.push(line);
  }
  return { messages, rest: buf, framed };
}

function startStdioServer() {
  const configRoot = resolveConfigRoot();
  let buf = Buffer.alloc(0);
  let framedMode = false;
  process.stdout.on('error', (err) => {
    if (err?.code !== 'EPIPE' && err?.code !== 'ERR_STREAM_DESTROYED') throw err;
  });
  process.stdin.on('error', (err) => {
    if (err?.code !== 'EPIPE' && err?.code !== 'ECONNRESET' && err?.code !== 'ERR_STREAM_DESTROYED') throw err;
  });
  const send = (obj) => {
    if (!obj) return;
    const json = JSON.stringify(obj);
    if (framedMode) {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };
  process.stdin.on('data', (chunk) => {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    if (buf.length + part.length > MAX_BUFFER_BYTES) {
      buf = Buffer.alloc(0);
      return;
    }
    buf = buf.length > 0 ? Buffer.concat([buf, part]) : part;
    const parsed = extractStdioMessages(buf);
    buf = parsed.rest;
    if (parsed.framed) framedMode = true;
    for (const raw of parsed.messages) {
      try { send(handleRpcMessage(JSON.parse(raw), configRoot)); } catch {}
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  startStdioServer();
}
