# Antigravity 側邊欄監控（agy-sidebar v1.3.2）

參考 `lumidarin/agy-capsule` 精簡重寫而成的 **純側邊欄＋全繁體中文** Antigravity 桌面版插件。

## 核心特色

- **純側邊欄、無底欄膠囊**：不注入對話輸入框、無須 `--remote-debugging-port=0` 啟動參數、不改動原生模型選擇器與思考強度滑桿。
- **極致低開銷**：細粒度 DOM 簽章與歷史用量內容雜湊（閒置期間零冗餘 DOM 重繪）、`prefsVersion` O(1) 設定同步、智慧動態輪詢（閒置降頻、隱藏休眠）、10 秒用量掃描節流、4 秒零配置檔案重載偵測。
- **全繁體中文與雙主題介面**：原生跟隨系統深色／淺色模式，具備連線狀態指示點、可收合歷史卡片、一鍵複製對話摘要、快速模式（「完整監控／極簡省電」）、外觀即時預覽條與設定 JSON 匯出／匯入。
- **快捷鍵**：`1` 切換統計、`2` 切換設定、`R` 立即重新整理（焦點不在輸入框時生效）。

## 安裝與更新

### Windows
雙擊或在終端機執行：
```bat
install.bat
```

### macOS / Linux
```sh
chmod +x install.sh uninstall.sh scripts/manage-plugin.sh
./install.sh
```

安裝後於 Antigravity **Plugins** 面板啟用「Antigravity 側邊欄監控」，在對話右上角 **… → Extensions → 側邊欄監控** 即可開啟。覆蓋更新時執行中的外掛會自動重載。

## 移除

- Windows：`uninstall.bat`
- macOS / Linux：`./uninstall.sh`

## 資料來源與限制

本插件為求極簡與穩定，已完整移除底欄膠囊與 CDP（`--remote-debugging-port`）注入，僅讀取本機 SQLite 對話資料庫與本機 Language Server 額度資訊：

- **新對話**：在尚未送出第一筆請求並寫入本機 `.db` 前，不會預估上下文，送出第一筆請求後即自動顯示。
- **純雲端對話**：未產生本機 SQLite 檔案的雲端對話暫不提供上下文與歷史用量統計。
