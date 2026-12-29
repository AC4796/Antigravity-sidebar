import { randomBytes } from 'node:crypto';
import { closeSync, constants as fsConstants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, fileStampKey, isUncPath, readJsonFile, stampByteSize } from './json_store.mjs';
import { redactSensitiveText } from './errors.mjs';
const O_NOFOLLOW = fsConstants.O_NOFOLLOW || 0;
const O_RDONLY_NF = fsConstants.O_RDONLY | O_NOFOLLOW;
const O_WRITE_EXCL_NF = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW;
const O_WRITE_TRUNC_NF = fsConstants.O_WRONLY | fsConstants.O_TRUNC | O_NOFOLLOW;
const SVG_XSS_RE = /(?:data\s*:\s*image\/svg\+xml|<\s*svg\b|javascript\s*:)/i;
function writeBufExclusiveNoFollow(p, buf) {
  const fd = openSync(p, O_WRITE_EXCL_NF, 0o600);
  try { writeFileSync(fd, buf); } finally { try { closeSync(fd); } catch {} }
}
function writeBufTruncNoFollow(p, buf) {
  const fd = openSync(p, O_WRITE_TRUNC_NF, 0o600);
  try { writeFileSync(fd, buf); } finally { try { closeSync(fd); } catch {} }
}
function ensureNonSymlinkDir(dir) {
  const pre = lstatSync(dir, LSTAT_NO_THROW);
  if (pre?.isSymbolicLink()) throw Object.assign(new Error('Refusing symlink directory'), { code: 'ELOOP' });
  if (!pre) mkdirSync(dir, MKDIR_RECURSIVE);
  const post = lstatSync(dir, LSTAT_NO_THROW);
  if (post?.isSymbolicLink()) throw Object.assign(new Error('Refusing symlink directory'), { code: 'ELOOP' });
}

const sidecarDir = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MASCOT_DIR = join(homedir(), '.gemini', 'config', 'agy-sidebar', 'mascot');
export const MASCOT_KEYS = Object.freeze(['gemini', 'hydrogen', 'carbon', 'argon', 'claude', 'xuner']);
export const MASCOT_STATES = Object.freeze(['idle', 'pressed', 'low', 'doze']);
export const MASCOT_EXTRA_STATES = Object.freeze(['happy']);
export const MASCOT_ACTION_STRIP_FRAMES = 16;
export function resolveMascotPose({ pressed = false, happy = false, lowQuota = false, dozing = false, autoExpr = true } = {}) {
  if (pressed) return 'pressed';
  if (autoExpr && happy) return 'happy';
  if (autoExpr && lowQuota) return 'low';
  if (autoExpr && dozing) return 'doze';
  return 'idle';
}
const MAX_QUOTES = 60;
const MAX_QUOTE_LEN = 120;
const MAX_CUSTOM_SOUND_CHARS = 720_000; // 完整容納 512KB 音訊檔的 Base64 與 MIME 參數標頭
const AUDIO_DATA_URI_RE = /^data:audio\/[a-z0-9.+-]+(?:;[a-z0-9.+-]+=[a-z0-9.+"'=_-]+)*;base64,[A-Za-z0-9+/=]+$/i;
const PNG_DATA_URI_RE = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/i;
const MAX_CUSTOM_SKIN_BYTES = 524_288;
const WS_CLEAN_RE = /[\r\n\t]+/g;
const QUOTE_CTRL_BIDI_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g;

export const DEFAULT_CAT_QUOTES = Object.freeze([
  '好模型……用起來真順手喵～',
  '爵士豪貓登場喵……',
  '你叫誰北美豆包！人家是哈基米貓貓喵！',
  '哈！被本貓抓到在偷懶了喵！',
  '如何發明新的化學元素喵……',
  '本貓極其極其極其極其極其厲害喵！',
  '哦貓貓……今天也要一起寫出好程式喵～',
  '？！老吳！？快把程式碼存檔喵！',
  '寫完這段記得起來伸懶腰喝口水喵～',
  '別怕 Bug，本貓豎起貓耳陪你一起抓喵！',
  '喵嗚～摸摸頭就能加一點靈感值喔！',
  '今天也是元氣滿滿的寫扣好日子喵～',
]);


export const CAT_THEME_LABELS = Object.freeze({
  gemini: '星光貓貓',
  hydrogen: 'Hydrogen 貓貓',
  carbon: 'Carbon 貓貓',
  argon: 'Argon 貓貓',
  claude: 'Claude 娘',
  xuner: '薰兒（梵醺兒）',
  custom: '自訂皮膚',
});

export const CAT_SOUL_NAMES = Object.freeze({
  catgirl: '哈基米貓娘',
  tsundere: '傲嬌星光喵',
  gentle: '溫柔治癒喵',
  geek: '硬核工程喵',
});

const VALID_MASCOT_THEMES = new Set([...MASCOT_KEYS, 'custom']);
export function pickMascotTheme(pref, modelName = '') {
  if (pref && pref !== 'auto' && VALID_MASCOT_THEMES.has(pref)) return pref;
  if (!modelName) return 'gemini';
  if (typeof modelName !== 'string') return 'gemini';
  const m = modelName.toLowerCase();
  if (m.includes('hydrogen')) return 'hydrogen';
  if (m.includes('carbon')) return 'carbon';
  if (m.includes('argon')) return 'argon';
  if (m.includes('claude')) return 'claude';
  return 'gemini';
}

export const CAT_SOUL_LINES = Object.freeze({
  resetGreeting: Object.freeze({
    catgirl: '我回到右下角陪主人寫扣啦喵～',
    tsundere: '哼！才不是想陪主人呢，只是右下角視野比較好而已喵！',
    gentle: '主人放心，我回到右下角安靜陪你繼續寫扣囉喵。',
    geek: '【座標歸位】已鎖定右下角安全區域，監測恢復正常喵！',
  }),
  workDone: Object.freeze({
    catgirl: '叮咚！這輪任務完成啦，主人快來驗收成果喵～',
    tsundere: '哼！這輪總算跑完了，主人快點來驗收，本貓才沒有幫你盯進度呢喵！',
    gentle: '辛苦了主人～這輪任務已經順利完成，有空再回來看看成果吧喵。',
    geek: '【任務完成】本輪生成與工具流程已結束，請主人檢視輸出結果喵！',
  }),
  workFail: Object.freeze({
    catgirl: '嗚嗚……這輪任務執行失敗了，主人快回來檢查一下喵！',
    tsundere: '喂、主人！這輪出錯中斷了啦，快回來修一下，別讓本貓白等喵！',
    gentle: '主人別著急，這輪任務中途失敗了，回來看看錯誤訊息我們再試一次喵。',
    geek: '【執行異常】本輪回報失敗狀態，建議主人立即檢查錯誤診斷資訊喵！',
  }),
});

export function pickSoulLine(kind, persona = 'catgirl', userCall = '主人') {
  if (!Object.hasOwn(CAT_SOUL_LINES, kind)) return '';
  const table = CAT_SOUL_LINES[kind];
  const tpl = Object.hasOwn(table, persona) ? table[persona] : table.catgirl;
  const call = userCall === '主人' ? '主人' : ((typeof userCall === 'string' ? userCall.trim() : '') || '主人');
  const out = call === '主人' ? tpl : tpl.replaceAll('主人', () => call);
  return out.includes('{{') ? formatCatLine(out, call) : out;
}

export const CAT_SOUL_GREET = Object.freeze({
  catgirl: '哈囉 {{user}}！哈基米貓娘隨時元氣滿滿陪你寫程式喵～',
  tsundere: '哼、才不是特地陪 {{user}} 寫程式呢……只是順路幫你看額度而已喵！',
  gentle: '{{user}} 辛苦囉～深呼吸一下，我會一直在這裡溫柔陪著你喵。',
  geek: '{{user}} 報到！遙測與快取已就緒，隨時準備一起除錯衝刺喵！',
});

export function createSoulVoiceEngine(personaNames) {
  const USER_MACRO_RE = /\{\{\s*user\s*\}\}/gi;
  const MASTER_RE = /主人/g;
  const TSUNDERE_END_RE = /喵[～！?？…。✨\s]*$/;
  const TRAIL_PUNCT_RE = /[～!！。]+$/;
  const CRY_PREFIX_RE = /^嗚嗚…+/;
  const HINT_PREFIX_RE = /^提醒一下～/;
  const DING_PREFIX_RE = /^叮咚！/;
  const TSUNDERE_POS_RE = /滿血|充沛|空間寬敞|省額度|完成|tok\/s|好耶|報到|準備好|開工|衝刺|羈絆|喜歡/;
  const TSUNDERE_O_RE = /喔(?=喵[～！?？…。✨\s]*$)/;
  const HURRY_RE = /趕快/g;
  const GEEK_PREFIX_RE = /^(?:嗚嗚…+|叮咚！|提醒一下～|哈！)/;
  const GEEK_ZOOM_RE = /咻咻咻/g;
  const GEEK_REST_RE = /熬夜會變熊貓眼的[～!]?|乖乖去蓋被被休息好不好/g;
  const GEEK_EAR_RE = /貓耳都要垂下來了，快去休息/g;

  const safeText = v => { if (typeof v === 'string') return v; if (v == null) return ''; try { return String(v); } catch { return ''; } };
  function formatCatLine(text, userCall = '主人') {
    const s = safeText(text);
    if (!s.includes('{{')) return s;
    const u = userCall === '主人' ? '主人' : (safeText(userCall).trim() || '主人');
    return s.replace(USER_MACRO_RE, () => u);
  }

  const EMPTY_VOICE_OPTS = Object.freeze({});
  function applySoulVoice(baseText, voiceOpts) {
    const { persona = 'catgirl', userCall: rawUserCall = '主人', kind = 'normal' } = (voiceOpts && typeof voiceOpts === 'object' ? voiceOpts : EMPTY_VOICE_OPTS);
    const userCall = rawUserCall === '主人' ? '主人' : safeText(rawUserCall);
    const p = (personaNames && Object.hasOwn(personaNames, persona)) ? persona : 'catgirl';
    const u = userCall === '主人' ? '主人' : (String(userCall || '').trim() || '主人');
    const raw = safeText(baseText);
    const s = (u !== '主人' && raw.includes('主人')) ? raw.replace(MASTER_RE, () => u) : raw;
    const t = s.includes('{{') ? s.replace(USER_MACRO_RE, () => u) : s;
    if (p === 'tsundere') {
      if (kind === 'late') {
        const core = t.replace(TSUNDERE_END_RE, '').replace(TRAIL_PUNCT_RE, '');
        return `哼，都這麼晚了！${core}，才不是擔心你呢喵！`;
      }
      const body = t.replace(CRY_PREFIX_RE, '真是的……').replace(HINT_PREFIX_RE, '喂、別說我沒提醒你，').replace(DING_PREFIX_RE, '哼！');
      const isPositive = TSUNDERE_POS_RE.test(body);
      const tail = kind === 'quote' ? '，別誤會了喵！' : isPositive ? '，本貓才沒誇你呢喵！' : '，快處理好啦喵！';
      const out = body.replace(TSUNDERE_O_RE, '').replace(TSUNDERE_END_RE, tail);
      return out.startsWith('哼') ? out : `哼……${out}`;
    }
    if (p === 'gentle') {
      const body = t.replace(CRY_PREFIX_RE, '沒關係喔，').replace(DING_PREFIX_RE, '好消息～').replace(HURRY_RE, '有空可以');
      const end = body.replace(TSUNDERE_END_RE, '喵。');
      if (kind === 'quote') return end;
      if (kind === 'late') return `辛苦 ${u} 了，${end}`;
      if (end.startsWith('好消息～') || end.startsWith('沒關係喔')) return end;
      return `${end.startsWith(u) ? '輕輕提醒～' : `輕輕提醒 ${u}～`}${end}`;
    }
    if (p === 'geek') {
      const clean = t
        .replace(GEEK_PREFIX_RE, '')
        .replace(GEEK_ZOOM_RE, '')
        .replace(GEEK_REST_RE, '建議立即存檔並休息')
        .replace(GEEK_EAR_RE, '疲勞指標過高，建議立即收工')
        .replace(TSUNDERE_END_RE, '（遙測喵）');
      return `${kind === 'late' ? '[護肝警示] ' : kind === 'quote' ? '[工程喵筆記] ' : '[遙測回報] '}${clean.trim()}`;
    }
    return t;
  }

  return { formatCatLine, applySoulVoice };
}

const _soulEngine = createSoulVoiceEngine(CAT_SOUL_NAMES);
export const formatCatLine = _soulEngine.formatCatLine;
export const applySoulVoice = _soulEngine.applySoulVoice;

function getMascotDataDir(opts = {}) {
  if (typeof opts?.dataDir === 'string' && opts.dataDir.length <= 2048 && !opts.dataDir.includes('\0') && opts.dataDir.trim() && !isUncPath(opts.dataDir) && !isUncPath(opts.dataDir.trim())) return resolve(opts.dataDir.trim());
  const env = opts?.env ?? process.env;
  if (typeof env?.AGY_SIDEBAR_MASCOT_DIR === 'string' && env.AGY_SIDEBAR_MASCOT_DIR.length <= 2048 && !env.AGY_SIDEBAR_MASCOT_DIR.includes('\0') && env.AGY_SIDEBAR_MASCOT_DIR.trim() && !isUncPath(env.AGY_SIDEBAR_MASCOT_DIR) && !isUncPath(env.AGY_SIDEBAR_MASCOT_DIR.trim())) {
    return resolve(env.AGY_SIDEBAR_MASCOT_DIR.trim());
  }
  return DEFAULT_MASCOT_DIR;
}

const jsonCache = new Map();
const MAX_QUOTES_BYTES = 131_072;
const MAX_SOUNDS_BYTES = 2_621_440;
const MAX_BOND_BYTES = 16_384;

function readCachedJson(filePath, fallback, transform = null, preStamp = undefined, maxBytes = fallback === DEFAULT_CAT_QUOTES ? MAX_QUOTES_BYTES : MAX_SOUNDS_BYTES) {
  const stamp = preStamp !== undefined ? preStamp : fileStampKey(filePath);
  if (!stamp) { jsonCache.delete(filePath); return fallback; }
  const hit = jsonCache.get(filePath);
  if (hit && hit.stamp === stamp) return hit.value;
  if (maxBytes > 0 && stampByteSize(stamp) > maxBytes) {
    primeJsonCache(filePath, fallback, stamp);
    return fallback;
  }
  try {
    const raw = maxBytes === 131_072 ? readJsonFile(filePath, 131_072) : readJsonFile(filePath, maxBytes);
    const value = transform ? transform(raw) : raw;
    primeJsonCache(filePath, value, stamp);
    return value;
  } catch (err) {
    if (err instanceof SyntaxError) primeJsonCache(filePath, fallback, stamp);
    else if (err?.code === 'ELOOP' || err?.code === 'EFBIG') primeJsonCache(filePath, fallback, stamp);
    return fallback;
  }
}

function primeJsonCache(filePath, value, stamp = fileStampKey(filePath)) {
  if (!stamp) { jsonCache.delete(filePath); return; }
  if (jsonCache.size >= 32 && !jsonCache.has(filePath)) jsonCache.delete(jsonCache.keys().next().value);
  jsonCache.set(filePath, { stamp, value });
}

function dropLoneHigh(s) {
  if (!s) return s;
  const c = s.charCodeAt(s.length - 1);
  return (c >= 0xD800 && c <= 0xDBFF) ? s.slice(0, -1).trimEnd() : s;
}
function sanitizeQuotes(raw) {
  if (!Array.isArray(raw)) return DEFAULT_CAT_QUOTES;
  const seen = new Set();
  const out = [];
  const scanLimit = Math.min(raw.length, 500);
  for (let i = 0; i < scanLimit && out.length < MAX_QUOTES; i++) {
    const item = raw[i];
    if (typeof item !== 'string' && !(typeof item === 'number' && Number.isFinite(item))) continue;
    const rawStr = typeof item === 'string' ? (item.length > MAX_QUOTE_LEN * 8 ? item.slice(0, MAX_QUOTE_LEN * 8) : item) : String(item);
    const line = dropLoneHigh(rawStr.replace(QUOTE_CTRL_BIDI_RE, '').replace(WS_CLEAN_RE, ' ').trim().slice(0, MAX_QUOTE_LEN).trimEnd());
    if (!line || seen.has(line)) continue;
    seen.add(line);
    out.push(line);
  }
  return out;
}

const DEFAULT_QUOTES_FILE = join(DEFAULT_MASCOT_DIR, 'quotes.json');
const DEFAULT_SOUNDS_FILE = join(DEFAULT_MASCOT_DIR, 'sounds.json');
const DEFAULT_BOND_FILE = join(DEFAULT_MASCOT_DIR, 'bond.json');
const mascotFilePath = (opts, file, defaultPath) => {
  const dir = getMascotDataDir(opts);
  return dir === DEFAULT_MASCOT_DIR ? defaultPath : join(dir, file);
};
const sanitizeNonEmptyQuotes = raw => {
  const clean = sanitizeQuotes(raw);
  return clean.length ? Object.freeze(clean) : DEFAULT_CAT_QUOTES;
};

export function readCatQuotes(opts = {}) {
  return readCachedJson(mascotFilePath(opts, 'quotes.json', DEFAULT_QUOTES_FILE), DEFAULT_CAT_QUOTES, sanitizeNonEmptyQuotes, undefined, MAX_QUOTES_BYTES);
}

export function saveCatQuotes(quotes, opts = {}) {
  if (!Array.isArray(quotes)) throw new Error('語錄清單不可為空');
  const clean = sanitizeQuotes(quotes);
  if (!clean.length) throw new Error('語錄清單不可為空');
  const filePath = mascotFilePath(opts, 'quotes.json', DEFAULT_QUOTES_FILE);
  const curStamp = fileStampKey(filePath);
  const cur = curStamp ? readCachedJson(filePath, DEFAULT_CAT_QUOTES, sanitizeNonEmptyQuotes, curStamp) : DEFAULT_CAT_QUOTES;
  if (cur.length === clean.length) {
    let same = true;
    for (let i = 0; i < clean.length; i++) {
      if (cur[i] !== clean[i]) { same = false; break; }
    }
    if (same) return cur;
  }
  const stamp = atomicWriteJson(filePath, clean);
  const frozen = Object.freeze(clean);
  primeJsonCache(filePath, frozen, stamp);
  return frozen;
}

const RM_FORCE = Object.freeze({ force: true });
const LSTAT_NO_THROW = Object.freeze({ throwIfNoEntry: false });
const MKDIR_RECURSIVE = Object.freeze({ recursive: true });
const MODE_600 = Object.freeze({ mode: 0o600 });

function safeRmFile(filePath) {
  if (!filePath || typeof filePath !== 'string' || filePath.includes('\0') || isUncPath(filePath)) return false;
  const dirSt = lstatSync(dirname(filePath), LSTAT_NO_THROW);
  if (dirSt?.isSymbolicLink()) return false;
  const fileSt = lstatSync(filePath, LSTAT_NO_THROW);
  if (fileSt?.isSymbolicLink()) return false;
  try { rmSync(filePath, RM_FORCE); } catch {}
  return true;
}

export function resetCatQuotes(opts = {}) {
  const filePath = mascotFilePath(opts, 'quotes.json', DEFAULT_QUOTES_FILE);
  safeRmFile(filePath);
  jsonCache.delete(filePath);
  return DEFAULT_CAT_QUOTES;
}

const checkSoundUri = v => (typeof v === 'string' && v.length > 0 && v.length <= MAX_CUSTOM_SOUND_CHARS && AUDIO_DATA_URI_RE.test(v)) ? v : '';
function sanitizeSoundConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_SOUNDS;
  const press = checkSoundUri(raw.press);
  const release = checkSoundUri(raw.release);
  const done = checkSoundUri(raw.done);
  return (!press && !release && !done) ? EMPTY_SOUNDS : Object.freeze({ press, release, done });
}

const EMPTY_SOUNDS = Object.freeze({ press: '', release: '', done: '' });
const SOUND_SLOTS = Object.freeze(['press', 'release', 'done']);
const AUDIO_URI_PARTS_RE = /^data:audio\/([a-z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/i;
const CUSTOM_AUDIO_EXTS = Object.freeze(['wav', 'mp3', 'm4a', 'ogg']);
let audioTmpSeq = 0;
const AUDIO_SUBTYPE_EXT = Object.freeze({ wav: 'wav', 'x-wav': 'wav', wave: 'wav', mpeg: 'mp3', mp3: 'mp3', mp4: 'm4a', m4a: 'm4a', 'x-m4a': 'm4a', aac: 'm4a', ogg: 'ogg', 'x-ogg': 'ogg', opus: 'ogg' });
function syncCustomAudio(dir, slot, uri) {
  if (!dir || typeof dir !== 'string' || dir.includes('\0') || isUncPath(dir)) return;
  const dirSt = lstatSync(dir, LSTAT_NO_THROW);
  if (dirSt?.isSymbolicLink()) return;
  const m = typeof uri === 'string' && uri && uri.length <= 740_000 ? AUDIO_URI_PARTS_RE.exec(uri) : null;
  const sub = m ? m[1].toLowerCase() : '';
  const ext = (sub && Object.hasOwn(AUDIO_SUBTYPE_EXT, sub)) ? AUDIO_SUBTYPE_EXT[sub] : '';
  for (let i = 0; i < CUSTOM_AUDIO_EXTS.length; i++) {
    const e = CUSTOM_AUDIO_EXTS[i];
    if (e !== ext) safeRmFile(join(dir, `custom-${slot}.${e}`));
  }
  if (!ext || SVG_XSS_RE.test(uri)) return;
  const audioPath = join(dir, `custom-${slot}.${ext}`);
  let tmp = '';
  try {
    ensureNonSymlinkDir(dir);
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 524_288) return;
    tmp = `${audioPath}.${process.pid}.${++audioTmpSeq}.${randomBytes(6).toString('hex')}.tmp`;
    writeBufExclusiveNoFollow(tmp, buf);
    try { renameSync(tmp, audioPath); tmp = ''; }
    catch (err) {
      if (err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES') { const ast = lstatSync(audioPath, LSTAT_NO_THROW); if (ast && ast.isSymbolicLink()) throw Object.assign(new Error('Refusing symlink audio overwrite'), { code: 'ELOOP' }); if (ast && !ast.isFile()) throw Object.assign(new Error('Refusing non-regular audio overwrite'), { code: 'EINVAL' }); writeBufTruncNoFollow(audioPath, buf); }
    }
  } catch {} finally {
    if (tmp) { try { rmSync(tmp, { force: true }); } catch {} }
  }
}
function readCustomSounds(opts = {}) {
  return readCachedJson(mascotFilePath(opts, 'sounds.json', DEFAULT_SOUNDS_FILE), EMPTY_SOUNDS, sanitizeSoundConfig, undefined, MAX_SOUNDS_BYTES);
}

export function saveCustomSounds(patch, opts = {}) {
  const cur = readCustomSounds(opts);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return cur;
  const next = { ...cur };
  for (let i = 0; i < SOUND_SLOTS.length; i++) {
    const key = SOUND_SLOTS[i];
    if (!Object.hasOwn(patch, key)) continue;
    const val = patch[key];
    if (val === '' || val === null) {
      next[key] = '';
    } else {
      const checked = checkSoundUri(val);
      if (checked) { next[key] = checked; continue; }
      throw new Error('自訂音效格式不支援或檔案過大（請小於 512KB）');
    }
  }
  if (next.press === cur.press && next.release === cur.release && next.done === cur.done) return cur;
  const filePath = mascotFilePath(opts, 'sounds.json', DEFAULT_SOUNDS_FILE);
  const audioDir = dirname(filePath);
  if (next.press !== cur.press) syncCustomAudio(audioDir, 'press', next.press);
  if (next.release !== cur.release) syncCustomAudio(audioDir, 'release', next.release);
  if (next.done !== cur.done) syncCustomAudio(audioDir, 'done', next.done);
  if (!next.press && !next.release && !next.done) {
    safeRmFile(filePath);
    jsonCache.delete(filePath);
    return EMPTY_SOUNDS;
  }
  const frozen = Object.freeze(next);
  const stamp = atomicWriteJson(filePath, frozen);
  primeJsonCache(filePath, frozen, stamp);
  return frozen;
}

const MASCOT_ASSETS_DIR = join(sidecarDir, 'assets', 'mascot');
const MASCOT_PNG_DIR = join(MASCOT_ASSETS_DIR, 'png');
let cachedBuiltInAssets = null;
function loadBuiltInMascotAssets() {
  if (cachedBuiltInAssets) return cachedBuiltInAssets;
  const sprites = {};
  for (const key of MASCOT_KEYS) {
    for (const st of [...MASCOT_STATES, ...MASCOT_EXTRA_STATES]) {
      const buf = readBuiltInMascotAssetBuffer(`${key}-${st}.png`);
      if (buf) sprites[`${key}-${st}`] = `data:image/png;base64,${buf.toString('base64')}`;
    }
    const actBuf = readBuiltInMascotAssetBuffer(`${key}-action-strip.png`);
    if (actBuf) sprites[`${key}-action-strip`] = `data:image/png;base64,${actBuf.toString('base64')}`;
  }
  const stripBuf = readBuiltInMascotAssetBuffer('xuner-strip.png');
  if (stripBuf) sprites['xuner-strip'] = `data:image/png;base64,${stripBuf.toString('base64')}`;
  const sounds = {};
  for (const snd of ['press', 'release', 'tap', 'knock']) {
    const buf = readBuiltInMascotAssetBuffer(`${snd}.wav`);
    if (buf) sounds[snd] = `data:audio/wav;base64,${buf.toString('base64')}`;
  }
  cachedBuiltInAssets = Object.freeze({ sprites: Object.freeze(sprites), sounds: Object.freeze(sounds) });
  return cachedBuiltInAssets;
}

const MASCOT_STATIC_SPRITE_URLS = Object.freeze({
  ...Object.fromEntries(MASCOT_KEYS.flatMap(k => [...MASCOT_STATES, ...MASCOT_EXTRA_STATES].map(st => [`${k}-${st}`, `/assets/mascot/${k}-${st}.png`]))),
  ...Object.fromEntries(MASCOT_KEYS.map(k => [`${k}-action-strip`, `/assets/mascot/${k}-action-strip.png`])),
  'xuner-strip': '/assets/mascot/xuner-strip.png',
});
const MASCOT_STATIC_SOUND_URLS = Object.freeze({
  press: '/assets/mascot/press.wav',
  release: '/assets/mascot/release.wav',
  tap: '/assets/mascot/tap.wav',
  knock: '/assets/mascot/knock.wav',
});
export const MASCOT_ASSET_FILES = Object.freeze([
  ...MASCOT_KEYS.flatMap(k => [...MASCOT_STATES, ...MASCOT_EXTRA_STATES].map(st => `${k}-${st}.png`)),
  ...MASCOT_KEYS.map(k => `${k}-action-strip.png`),
  'xuner-strip.png',
  'press.wav', 'release.wav', 'tap.wav', 'knock.wav',
]);
const BUILTIN_MASCOT_ASSETS = new Set(MASCOT_ASSET_FILES);
const rawAssetCache = new Map();
const MAX_BUILTIN_ASSET_BYTES = 4_194_304;
export function readBuiltInMascotAssetBuffer(filename) {
  if (typeof filename !== 'string' || !BUILTIN_MASCOT_ASSETS.has(filename)) return null;
  const name = filename;
  const cached = rawAssetCache.get(name);
  if (cached) return cached;
  const fullPath = name.endsWith('.png') ? join(MASCOT_PNG_DIR, name) : join(MASCOT_ASSETS_DIR, name);
  let fd = -1;
  try {
    fd = openSync(fullPath, O_RDONLY_NF);
    const fst = fstatSync(fd);
    if (!fst.isFile() || fst.size <= 0 || fst.size > MAX_BUILTIN_ASSET_BYTES) return null;
    const buf = readFileSync(fd);
    if (buf.length > MAX_BUILTIN_ASSET_BYTES) return null;
    rawAssetCache.set(name, buf);
    return buf;
  } catch {
    return null;
  } finally {
    if (fd >= 0) try { closeSync(fd); } catch {}
  }
}

const clampBond = v => {
  const raw = typeof v === 'number' ? v : (typeof v === 'string' && v.length <= 64 && v.trim() ? Number(v) : NaN);
  const n = Math.floor(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(999999, n) : 0;
};

const sanitizeBond = raw => clampBond(raw?.petCount);
export function readCatBond(opts = {}) {
  return readCachedJson(mascotFilePath(opts, 'bond.json', DEFAULT_BOND_FILE), 0, sanitizeBond, undefined, MAX_BOND_BYTES);
}

function writeCatBond(count, opts) {
  const filePath = mascotFilePath(opts, 'bond.json', DEFAULT_BOND_FILE);
  const stamp = atomicWriteJson(filePath, { petCount: count });
  primeJsonCache(filePath, count, stamp);
  return count;
}

export function saveCatBond(nextCount, opts = {}) {
  const count = clampBond(nextCount);
  const cur = readCatBond(opts);
  return count === cur ? cur : writeCatBond(count, opts);
}

export function bumpCatBond(delta = 1, opts = {}) {
  const cur = readCatBond(opts);
  const rawDelta = typeof delta === 'number' ? delta : (typeof delta === 'string' && delta.length <= 64 && delta.trim() ? Number(delta) : NaN);
  const step = Number.isFinite(rawDelta) ? Math.max(0, Math.min(1000, Math.floor(rawDelta))) : 0;
  if (step === 0) return cur;
  const next = clampBond(cur + step);
  return next === cur ? cur : writeCatBond(next, opts);
}

const EMPTY_MASCOT_FLAGS = Object.freeze({});
const customSkinCache = new Map();
let skinWriteSeq = 0;
const customSkinPath = opts => join(getMascotDataDir(opts), 'custom-idle.png');

export function getCustomSkinStamp(opts = {}) {
  return fileStampKey(customSkinPath(opts));
}

const isPngHeader = b => b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;

function readCustomSkinEntry(opts = {}) {
  const p = customSkinPath(opts);
  if (isUncPath(p)) { customSkinCache.delete(p); return null; }
  const dirSt = lstatSync(dirname(p), LSTAT_NO_THROW);
  if (dirSt?.isSymbolicLink()) { customSkinCache.delete(p); return null; }
  const stamp = fileStampKey(p);
  if (!stamp) { customSkinCache.delete(p); return null; }
  const hit = customSkinCache.get(p);
  if (hit && hit.stamp === stamp) return hit;
  if (stampByteSize(stamp) > MAX_CUSTOM_SKIN_BYTES) {
    const entry = { stamp, buf: null };
    if (customSkinCache.size >= 8 && !customSkinCache.has(p)) customSkinCache.delete(customSkinCache.keys().next().value);
    customSkinCache.set(p, entry);
    return entry;
  }
  let fd = -1;
  try {
    fd = openSync(p, O_RDONLY_NF);
    const fst = fstatSync(fd);
    const raw = (fst.isFile() && fst.size <= MAX_CUSTOM_SKIN_BYTES) ? readFileSync(fd) : null;
    const buf = (raw && raw.length <= MAX_CUSTOM_SKIN_BYTES && isPngHeader(raw)) ? raw : null;
    const entry = { stamp, buf };
    if (customSkinCache.size >= 8 && !customSkinCache.has(p)) customSkinCache.delete(customSkinCache.keys().next().value);
    customSkinCache.set(p, entry);
    return entry;
  } catch {
    customSkinCache.delete(p);
    return null;
  } finally {
    if (fd >= 0) try { closeSync(fd); } catch {}
  }
}

export function readCustomSkinBuffer(opts = {}) {
  return readCustomSkinEntry(opts)?.buf ?? null;
}

export function saveCustomSkin(dataUri, opts = {}) {
  if (typeof opts?.dataDir === 'string' && (opts.dataDir.length > 2048 || isUncPath(opts.dataDir) || isUncPath(opts.dataDir.trim()))) return { ok: false, error: '拒絕使用 UNC 網路路徑' };
  const dir = getMascotDataDir(opts);
  if (isUncPath(dir)) return { ok: false, error: '拒絕使用 UNC 網路路徑' };
  const p = join(dir, 'custom-idle.png');
  if (!dataUri) {
    if (!safeRmFile(p)) return { ok: false, error: '拒絕在符號連結目錄操作自訂皮膚' };
    customSkinCache.delete(p);
    return { ok: true, hasCustomSkin: false };
  }
  if (typeof dataUri !== 'string' || dataUri.length > 740_000) return { ok: false, error: '圖片過大（上限 512 KB）' };
  if (SVG_XSS_RE.test(dataUri)) return { ok: false, error: '基於安全考量，已封鎖 SVG 或腳本型資料網址' };
  const m = PNG_DATA_URI_RE.exec(dataUri.trim());
  if (!m) return { ok: false, error: '僅支援 PNG 格式圖片' };
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > MAX_CUSTOM_SKIN_BYTES || !isPngHeader(buf)) {
    return { ok: false, error: 'PNG 檔頭或檔案大小無效' };
  }
  const tmp = `${p}.${process.pid}.${Date.now()}.${++skinWriteSeq}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    ensureNonSymlinkDir(dir);
    writeBufExclusiveNoFollow(tmp, buf);
    try {
      renameSync(tmp, p);
    } catch (renameErr) {
      if (renameErr?.code !== 'EPERM' && renameErr?.code !== 'EBUSY' && renameErr?.code !== 'EACCES') throw renameErr;
      const dstLstat = lstatSync(p, LSTAT_NO_THROW);
      if (dstLstat && dstLstat.isSymbolicLink()) throw Object.assign(new Error('Refusing symlink skin overwrite'), { code: 'ELOOP' });
      if (dstLstat && !dstLstat.isFile()) throw Object.assign(new Error('Refusing non-regular skin overwrite'), { code: 'EINVAL' });
      writeFileSync(p, buf);
      try { rmSync(tmp, RM_FORCE); } catch {}
    }
  } catch (err) {
    try { rmSync(tmp, RM_FORCE); } catch {}
    return { ok: false, error: `寫入自訂皮膚失敗：${redactSensitiveText(err?.message || 'IO 錯誤')}` };
  }
  const stamp = fileStampKey(p);
  if (stamp) {
    if (customSkinCache.size >= 8 && !customSkinCache.has(p)) customSkinCache.delete(customSkinCache.keys().next().value);
    customSkinCache.set(p, { stamp, buf });
  }
  return { ok: true, hasCustomSkin: true, bytes: buf.length };
}

export function buildMascotState(opts = {}, flags = EMPTY_MASCOT_FLAGS) {
  const { includeAssets = false, includeSounds = false, assetUrls = false } = (flags && typeof flags === 'object' ? flags : EMPTY_MASCOT_FLAGS);
  const quotes = readCatQuotes(opts);
  const customSounds = readCustomSounds(opts);
  const petCount = readCatBond(opts);
  const customSkinEntry = readCustomSkinEntry(opts);
  const customSkinBuf = customSkinEntry?.buf ?? null;
  const hasCustomSkin = Boolean(customSkinBuf);
  const base = {
    ok: true,
    quotes,
    petCount,
    hasCustomSkin,
    hasCustomPress: Boolean(customSounds.press),
    hasCustomRelease: Boolean(customSounds.release),
    hasCustomDone: Boolean(customSounds.done),
  };
  if (!includeAssets && !includeSounds) return base;
  if (assetUrls) {
    base.sounds = (!customSounds.press && !customSounds.release && !customSounds.done)
      ? MASCOT_STATIC_SOUND_URLS
      : {
          press: customSounds.press || MASCOT_STATIC_SOUND_URLS.press,
          release: customSounds.release || MASCOT_STATIC_SOUND_URLS.release,
          done: customSounds.done || '',
          tap: MASCOT_STATIC_SOUND_URLS.tap,
          knock: MASCOT_STATIC_SOUND_URLS.knock,
        };
    if (includeAssets) { const sv = hasCustomSkin ? encodeURIComponent(customSkinEntry.stamp || String(customSkinBuf.length)) : ''; base.sprites = hasCustomSkin ? { ...MASCOT_STATIC_SPRITE_URLS, 'custom-idle': `/assets/mascot/custom-idle.png?t=${sv}`, 'custom-pressed': `/assets/mascot/custom-idle.png?t=${sv}` } : MASCOT_STATIC_SPRITE_URLS; }
    return base;
  }
  const builtIn = loadBuiltInMascotAssets();
  base.sounds = (!customSounds.press && !customSounds.release && !customSounds.done)
    ? builtIn.sounds
    : {
        press: customSounds.press || builtIn.sounds.press || '',
        release: customSounds.release || builtIn.sounds.release || '',
        done: customSounds.done || '',
        tap: builtIn.sounds.tap || '',
        knock: builtIn.sounds.knock || '',
      };
  if (includeAssets) {
    if (hasCustomSkin) {
      const skinUri = `data:image/png;base64,${customSkinBuf.toString('base64')}`;
      base.sprites = { ...builtIn.sprites, 'custom-idle': skinUri, 'custom-pressed': skinUri };
    } else {
      base.sprites = builtIn.sprites;
    }
  }
  return base;
}
