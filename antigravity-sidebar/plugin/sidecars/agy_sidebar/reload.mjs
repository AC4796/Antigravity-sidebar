import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// 監聽已安裝檔案變動以自動重載（4 秒輪詢、零 JSON 序列化指紋以降低 GC 與系統呼叫開銷）
export function startSelfReloadWatcher(directory, onChanged, { pollMs = 4000, settleMs = 1500 } = {}) {
  const pluginDirectory = resolve(directory, '../..');
  const manifestPath = join(pluginDirectory, 'plugin.json');
  const markerPath = join(pluginDirectory, '.update-in-progress');

  const snapshot = () => {
    try {
      if (existsSync(markerPath)) return null;
      const files = readdirSync(directory).filter(name => /\.(mjs|js|json|html|css)$/.test(name)).sort();
      let sig = '';
      for (const name of files) {
        const stat = statSync(join(directory, name));
        sig += `${name}:${stat.mtimeMs}:${stat.size}|`;
      }
      const mStat = statSync(manifestPath);
      sig += `plugin.json:${mStat.mtimeMs}:${mStat.size}`;
      return sig;
    } catch {
      return null;
    }
  };

  let baseline = snapshot();
  let pending = null;
  let changedAt = 0;
  const timer = setInterval(() => {
    const current = snapshot();
    if (current === null || current === baseline) { pending = null; return; }
    if (baseline === null) { baseline = current; return; }
    if (current !== pending) { pending = current; changedAt = Date.now(); return; }
    if (Date.now() - changedAt < settleMs) return;
    clearInterval(timer);
    onChanged();
  }, pollMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
