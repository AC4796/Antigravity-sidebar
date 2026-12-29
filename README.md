# 哈基米（Antigravity 純側邊欄監控 × Windows 桌面貓貓掛件）v1.0.946

個人自用，不管issue，侵刪，純ai，面板與審美都基於capsule

專為 Google Antigravity 桌面端打造的超輕量、100% 繁體中文原生外掛——堅持 **零 `app.asar` 修補、零底欄膠囊、零 `--remote-debugging-port`（CDP）、零 `npm install`、零 LLM Hook 額外 Token 開銷、零磁碟 DLL 快取**，並以淺色主題優先（`color-scheme: light dark`）與系統外觀自然融合。

## 核心特色

### 1. Windows 原生透明桌面懸浮貓貓掛件 × 「茯笙」雙向橋接
- **輕量原生 WPF 透明懸浮層**：隨外掛啟動自動出現於螢幕右下角，透明去背、支援多螢幕自由拖曳與精準底部錨點記憶、拔除副螢幕或切換 DPI 自動歸位、四角快速停靠與鎖定防誤拖。
- **視覺與互動細節**：70%／85%／100% 透明度（滑鼠移入自動恢復 100% 清晰）、`ClearType` 次像素字體銳化、`Ctrl + 滾輪` 快速縮放與 `Ctrl+0` 還原 100%、全區中鍵（立繪／角標／氣泡）或右鍵純 Win32 一鍵喚回／最小化 Antigravity 主視窗、`Ctrl+N`／右鍵免 CDP 原地開新對話。
- **8 態精細工作燈與即時播報**：涵蓋排隊／思考／輸出／幹活／等待／出錯／中斷等工作狀態，底部迷你狀態膠囊支援單擊切換播報、雙擊複製狀態；並具備深夜「💤 該睡囉」打盹微標、AI 長任務完成報喜、勿擾模式、永遠置頂切換、懸停氣泡暫停倒數、以及 `Esc`／右鍵收合。
- **外部桌寵協同**：支援與 **「茯笙」（`gemini-pet-rs` v0.0.565）** 進行雙向 IPC 橋接，並於側邊欄收合時自動維持背景護航同步。

### 2. 統計監控分頁（快捷鍵 `1`）× Google Flow／Colab Pro+ 即時狀態連動
- **上下文與快取遙測**：上下文視窗四段占比與懸停精確數值、快取命中率與過期倒數、最近請求首字延遲／`tok/s`、本對話平均速度與思考明細、本輪統計與一鍵匯出 Markdown 對話快照／「一鍵複製恢復詞」（Rehydrate Prompt）。
- **多池模型額度與歷史分析**：支援各模型池額度圓環／長條與重置倒數、跟隨強調主題色的每日／累計雙模式 Token 活動熱力圖與按模型堆疊柱狀圖。
- **獨立版 Google Flow 與 Colab Pro+ 狀態卡片**：自動讀取獨立版 **Google Flow（小洛 Flow Studio）** 之 `plugin_data/google-flow/state.json`，即時同步積分餘額、生成任務與 **Google Colab** 運算狀態（精確區分「排隊中」與「正在執行」、內建無障礙 `progressbar` 進度條、辨識 `T4`/`L4`/`A10G`/`A100`/`V100`/`H100`/`H200`/`B200`/`TPU`/`v5e`/`v6e` 等加速器標籤，以及 Colab 異常紅色警示與桌寵／貓貓播報連動）。

### 3. 專屬貓貓分頁（快捷鍵 `2`）
- **6 款內建透明立繪與自訂皮膚**：內建星光 Gemini、Hydrogen、Carbon、Argon、Claude 娘與 **薰兒（梵醺兒）** 6 幀 GPU 待機動畫；支援匯入 **自訂透明 PNG 皮膚**（自動裁切透明邊界並即時同步桌寵，右鍵更換、`Shift+右鍵` 清除）。
- **表情、台詞與羈絆養成**：4 態動態表情聯動（待機／按下／低額度／深夜打盹）、跟隨模型自動換裝、80%–140% 立繪縮放、4 種靈魂說話風格（貓娘／傲嬌／溫柔／工程）與自訂稱呼 `{{user}}`、五項指標隨點即播列、雙內建預設音效（小黃鴨／清脆敲擊）與自訂按下／鬆開 WAV 音效同步桌寵、5 階羈絆等級、個人語錄本，以及「一鍵喚出掛件」與細項控制。

### 4. 設定分頁（快捷鍵 `3`）與節能／安全守護
- **快速配置與自訂篩選**：跨分頁即時設定搜尋列（快捷鍵 `/`）、三欄快速模式卡片（⚡ 完整監控／🍃 極簡省電／🐾 掛件專注）、點擊「已自訂 N 項」快速篩選與雙擊還原單項。
- **主題同步與資料管理**：5 款強調主題色盤（星海藍／霓光紫／翡翠綠／琥珀金／櫻桃玫紅，同步側邊欄、熱力圖與桌寵）、即時外觀預覽、快捷鍵速查表（`?`）、外部狀態列額度匯出（`quota-export.json`）、筆電離電自動省電守護、自適應額度限流退避（支援 `Retry-After`）、以及一鍵完整備份（設定＋語錄＋羈絆進度）與 JSON 匯入。

## 搭檔 MCP（`mascot_companion`）與繁中 Skills

- **零相依 `mascot_companion` MCP**（`plugin/mascot_mcp/index.mjs`）：
  - `mascot_say`：讓 AI 主動觸發哈基米桌面掛件或茯笙彈出搭檔播報氣泡，可選提示音與色調（`normal` / `warn` / `error`）。
  - `get_quota_summary`：讓 AI 即時讀取本機側邊欄監測之目前模型、上下文占用、五小時／每週額度與 Google Flow／Colab 狀態摘要。
- **內附兩款繁體中文 Skill**（`plugin/skills/`）：
  - `code-reviewer`：程式碼品質、邊界條件與安全審查工作流。
  - `test-engineer`：自動化測試設計、回歸驗證與壓測工作流。

## 常用快捷鍵與操作速查

| 位置 | 操作 / 快捷鍵 | 功能說明 |
| :--- | :--- | :--- |
| 側邊欄 | `1` / `2` / `3` | 切換「統計監控」／「專屬貓貓」／「設定」分頁 |
| 側邊欄 | `/` | 聚焦跨分頁即時設定搜尋列 |
| 側邊欄 | `?` | 開啟快捷鍵速查表 |
| 桌面掛件 | `Ctrl + 滾輪` / `Ctrl+0` | 即時縮放掛件尺寸／還原 100% |
| 桌面掛件 | 中鍵單擊（全區） | 純 Win32 一鍵喚回或最小化 Antigravity 主視窗 |
| 桌面掛件 | `Ctrl+N` 或右鍵選單 | 免 CDP 原地快速開新對話／切換停靠、透明度與勿擾 |
| 桌面掛件 | `Esc` 或右鍵氣泡 | 立即收合播報氣泡（滑鼠懸停可暫停自動倒數） |

## 安裝、更新與移除

- **Windows**：解壓縮後雙擊 `install.bat`（覆寫安裝至 `%USERPROFILE%\.gemini\config\plugins\agy-sidebar`，自動相容非 ASCII 使用者路徑，零 `npm install`），再重啟 Antigravity；移除時雙擊 `uninstall.bat`。
- **macOS / Linux**：於專案目錄執行 `./install.sh`（移除執行 `./uninstall.sh`）。
- **個人資料保存**：個人設定、貓貓語錄、羈絆進度、自訂皮膚與自訂音效皆獨立保存於 `~/.gemini/config/agy-sidebar/`，更新或移除外掛皆不會遺失。

## 自動化測試與驗證

可於專案根目錄執行完整三平台回歸測試套件（內含 278 組單元／回歸測試與高頻壓力測試，覆蓋 Linux、Windows 與 macOS 路徑與安全邊界）：

```bash
node test/sidebar.test.mjs
AGY_TEST_PLATFORM=win32 node test/sidebar.test.mjs
AGY_TEST_PLATFORM=darwin node test/sidebar.test.mjs
```

## 參考專案與致謝

本專案在設計與實作過程中參考了以下優秀的開源專案與社群生態（並維持純原生、零 `app.asar` 修補、零 CDP、零 `npm install` 之獨立架構）：

- **[Lumidarin/agy-capsule](https://github.com/Lumidarin/agy-capsule)**（MIT）：參考其 Antigravity 本地對話 SQLite 遙測解析概念（上下文視窗構成拆解、快取命中率與過期倒數、首字延遲／`tok/s` 統計、多池模型額度視覺呈現與側邊欄資訊架構）。
- **antigravity-catgirl-quota-plugin（反重力貓貓外掛，by `MC-10086`）**（原始碼 MIT；第三方角色素材依原權利人聲明）：參考其 Windows 原生透明 WPF 桌面貓貓掛件互動體驗、多模型角色立繪與「薰兒（梵醺兒）」動畫設計、自訂 PNG 皮膚自動 Alpha 裁切、雙段音效與搭檔 MCP 報喜構想；其點擊互動手感亦源自 **[MeteorNOX/DeepSeek-Balance-Whale-Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)**。
- **[yuhaojie217/antigravity-community-kit](https://github.com/yuhaojie217/antigravity-community-kit)**（MIT）：參考其 Antigravity 社群主題色系、側邊欄卡片視覺美學與效率增強功能構想。
- **[IMLIULIAN/supergravity](https://github.com/IMLIULIAN/supergravity)**（Apache-2.0）：參考其 Google AI Ultra 生態（Google Colab Pro+、Google Flow 等）整合思路、任務狀態監控與安全護欄概念。
- **[LanceHE6/agy-google-flow](https://github.com/LanceHE6/agy-google-flow)**：支援自動讀取獨立版 **Google Flow（小洛 Flow Studio）** 的 `plugin_data/google-flow/state.json`，即時同步積分餘額、生成任務與 Colab 運算進度。
- 亦支援與外部桌寵 **「茯笙」（`gemini-pet-rs` v0.0.565）** 進行雙向 IPC 橋接協同運作。

> 第三方素材聲明：「薰兒（梵醺兒）」等第三方參考立繪與動畫素材之著作權歸原權利人所有，僅供個人學習交流與非商業展示使用，請勿用於商業用途或單獨再分發。
