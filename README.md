# LabelQA — Zero-Upload Audio & Transcript QA Extension / 通用语音标注质检插件

**Real-time local DSP audio quality checker & transcript linter overlay for Label Studio and any web-based ASR annotation platform (Chrome MV3).**

**面向 Label Studio 与各类自研/第三方 Web 语音标注平台的零上传实时声学体检 + 转写质检 Chrome 插件（MV3）。**

[English](#english) · [简体中文](#简体中文) · [中文/方言 ASR 质检红线标准](./docs/asr-qa-standards.zh.md)

> **Release status / 发布状态 — `v0.1.0` as-is**
>
> LabelQA `v0.1.0` is released **as-is** as an initial MVP snapshot. It is provided without any ongoing maintenance commitment and with no v0.2 roadmap or schedule.
>
> LabelQA `v0.1.0` 按现状（**as-is**）发布，为初始 MVP 快照，不做持续维护承诺，也不承诺 v0.2 排期。

---

## English

### Why LabelQA?

Audio & ASR data annotation teams lose hours every day catching silent clips, clipped peaks, abrupt cutoffs, missing transcripts, and pipeline-breaking dirty characters (`|`, zero-width spaces, stray newlines) only *after* batch export.

**LabelQA** is a lightweight (<80 KB gzip), **zero-upload** Chrome MV3 **Label Studio audio QA extension** and universal web audio QA overlay:

- **Works on Label Studio & Any Web Platform**: Two-layer adapter architecture — Layer 1 auto-detects `AudioContext.decodeAudioData` PCM buffers, `<audio>`/`<video>` elements, and active transcript inputs on any web platform; Layer 2 adds native Label Studio task-ID and action button recognition.
- **100% Local Web Worker DSP**: Single-pass O(1)-memory PCM analysis computes silence ratio, effective speech duration, leading/trailing silence, peak/RMS dBFS, clipping ratio, and abrupt cutoff detection in **<30 ms** for 30s audio — with zero network requests.
- **Read-Only Transcript Linter**: Checks CJK / English / mixed speech rate (flags possible omissions or overly fast alignment), detects `|` pipe separators (SubFix/Kaldi breakers), invisible Unicode control chars, stray newlines, and edge whitespace without ever mutating the host textarea.
- **10-Second Pick-to-Bind & Unified Shortcuts**: Bind any platform's Submit / Next / Skip / Reject buttons per hostname with one click, plus universal playback speed (`0.5x–2.0x`), ±2s seek, A-B loop, and one-click structured reject reason copy.
- **Side Panel QA History & Lossless Export**: Stores local QA telemetry in IndexedDB and exports strict RFC 4180 CSV (UTF-8, no BOM), JSONL, and Markdown QA summaries.

### Architecture

```text
+-----------------------------------------------------------------------------+
|  Web Annotation Page (Label Studio / Custom Platform)                       |
|                                                                             |
|  [MAIN World: page-hook.js]                                                 |
|    - Non-blocking AudioContext.prototype.decodeAudioData bypass             |
|    - <audio>/<video> media lifecycle observer                               |
|                | window.postMessage (mono Float32 PCM / media events)       |
|                v                                                            |
|  [ISOLATED World: content.js]                                               |
|    - Layer 1 Generic Adapter + Layer 2 Label Studio Adapter                 |
|    - SessionGuard (monotonic mediaSessionId rejects stale SPA results)      |
|    - Zero-fetch Blob DSP Worker (dsp.worker.js via Transferable)            |
|    - Singleton Closed Shadow DOM Floating Capsule (#labelqa-overlay-root)   |
|    - Unified Shortcuts & Pick-to-Bind Selector Generator                    |
+-------------------------------+---------------------------------------------+
                                | chrome.runtime.sendMessage (QA_REPORT, etc.)
                                v
+-----------------------------------------------------------------------------+
|  MV3 Background Service Worker (background.js)                              |
|    - Idempotent two-stage injection (PING -> MAIN -> ISOLATED)              |
|    - activeTab by default; optional per-domain host permissions             |
|    - Local IndexedDB (labelqa_db) & chrome.storage.local                    |
+-------------------------------+---------------------------------------------+
                                | Real-time broadcast & GET_STATE
                                v
+-----------------------------------------------------------------------------+
|  Chrome Side Panel (sidepanel.html / sidepanel.js)                          |
|    - Live Traffic-Light Telemetry & Metric Cards                            |
|    - Filterable QA History + RFC 4180 CSV / JSONL / Markdown Export         |
|    - Custom Thresholds, Domain Toggles, Bound Selectors, ZH/EN Toggle       |
+-----------------------------------------------------------------------------+
```

### Six Core Invariants (I1–I6)

| ID | Invariant | Guarantee |
|---|---|---|
| **I1** | **Read-Only by Default** | LabelQA never mutates host transcript `<textarea>` / `contenteditable` values automatically; it only lints and copies structured reject reasons on explicit user action. |
| **I2** | **Zero Playback Disruption** | `page-hook.js` wraps `decodeAudioData` in isolated `try/catch` and passes through original results untouched; host audio playback never fails or stalls even on malformed buffers. |
| **I3** | **Stale-Result Rejection (SPA Safe)** | Every SPA task switch increments a monotonic `mediaSessionId` (`SessionGuard`). Out-of-order async Worker finishes from previous tasks are discarded silently. |
| **I4** | **Zero-Upload Privacy** | Strict CSP `connect-src 'none'`, zero external `fetch`/`XHR`/telemetry calls, minimal permissions (`activeTab`, `storage`, `sidePanel`, `scripting`, no `<all_urls>`). All PCM & transcripts stay in-memory / local IndexedDB. |
| **I5** | **Lossless Export Conservation** | RFC 4180 CSV (UTF-8 without BOM) and JSONL exports preserve exact row count (`N` reports -> `1 + N` CSV rows / `N` JSONL lines) and losslessly round-trip `|`, `,`, `"`, `\r\n`, emoji, and leading/trailing spaces. |
| **I6** | **Idempotent Injection & Singleton DOM** | `background.js` probes via `PING` before injecting; `page-hook.js` guards with a window flag; `overlay.ts` maintains strictly 1 Closed Shadow DOM host (`#labelqa-overlay-root`) across repeated activations. |

### Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Alt + Up` / `Alt + Down` or `Alt + 1..4` | Playback speed (`0.5x`, `1.0x`, `1.25x`, `1.5x`, `2.0x`) |
| `Alt + Left` / `Alt + Right` | Seek `-2s` / `+2s` |
| `Alt + [` / `Alt + ]` / `Alt + \` | Set Loop A / Set Loop B / Toggle A-B Loop |
| `Alt + R` | Copy structured reject reason with measured metrics |
| `Alt + Enter` / `Alt + N` / `Alt + S` | Trigger bound Submit / Next / Skip buttons |

### Quick Start (Install from GitHub Releases / Load Unpacked in Chrome)

**Option A — Prebuilt release (no build required):** download `labelqa-v0.1.0.zip` from GitHub Releases, unzip it, then load the unzipped directory as an unpacked extension in Chrome (steps 1–4 below).

**Option B — Build from source:**

```bash
git clone <repo-url> labelqa
cd labelqa
npm install
npm run build
```

1. Open `chrome://extensions/` in Chrome (120+).
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the generated `dist/` directory (or the unzipped release directory).
4. Open Label Studio (or any audio annotation web page) and click the **LabelQA** icon in the toolbar to activate.

### Development & Verification

```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest unit, fast-check property, race & 30s DSP benchmark tests
npm run build       # Build MV3 dist/ & print gzip size breakdown
npm run package     # Package release/labelqa-v0.1.0.zip
npm run test:e2e    # Playwright real Chromium MV3 extension E2E suite
```

---

## 简体中文

### 为什么需要 LabelQA（通用语音标注质检插件）？

在做 ASR 语音识别、方言转写或声学数据标注时，全静音、首尾静音过长、爆音削波、尾音截断、漏标以及会击穿训练流水线的 `|` 管道符/不可见零宽字符，往往要等到整批导出跑脚本才发现，返工成本极高。

**LabelQA** 是一款开源、**纯本地零上传**的 Chrome MV3 **通用语音标注质检插件**，开箱适配 Label Studio 与任意自研/外包 Web 语音标注平台：

- **双层跨平台架构**：
  - **Layer 1 通用核心**：旁路拦截 `AudioContext.decodeAudioData`（兼顾原生 `<audio>`/`<video>`），自动追踪聚焦转写框，10 秒「点选绑定」任意平台的提交/下一题/跳过/打回按钮。
  - **Layer 2 Label Studio 薄适配**：自动识别任务 ID、波形画布与操作按钮。
- **毫秒级纯本地 DSP 引擎**：独立 Blob Web Worker 单遍 O(1) 内存流式扫描，30 秒音频分析耗时 **<30 ms**，实时输出静音占比、有效语音时长、首尾静音、峰值/RMS dBFS、削波率与截断告警。
- **只读转写 Linter**：按中/英/混排动态计算语速并提示疑似漏标，毫秒级拦截 `|` 分隔符、零宽字符、孤立换行与首尾空白，严格不篡改原文本框内容。
- **统一快捷键 + 一键打回理由**：跨平台统一倍速、±2 秒快进退、A-B 区间循环，按 `Alt+R` 一键复制带实测数值的标准化打回理由（如 `[静音过长 62.4% | 峰值 -0.1dB 削波 1.85% | 含非法分隔符 |]`）。
- **Side Panel 质检工作台**：本地 IndexedDB 沉淀历史流水，支持按状态/域名筛选、自定义全套声学与语速阈值、以及严格 RFC 4180 无损 **CSV / JSONL / Markdown 摘要**一键导出。

### 默认质检阈值（可在 Side Panel 实时调整）

| 指标 | 告警 (Warn) | 打回 (Error) | 说明 |
|---|---|---|---|
| VAD 静音门限 | `-40 dBFS` | — | 20ms 帧 + 40ms 起振 / 100ms 拖尾防抖 |
| 静音占比 | `>= 45%` | `>= 60%` | 静音帧占整段音频比例 |
| 首 / 尾静音 | `> 1.5s` | — | 开头或结尾冗余静音时长 |
| 爆音削波率 | `>= 0.1%` | `>= 1.0%` | 采样幅值 `>= 0.999` 占比 |
| 低音量告警 | 峰值 `< -24 dBFS` | — | 提示增益不足或离麦过远 |
| 中文语速 | `< 1.5` 或 `> 8.5` 字/秒 | `< 0.75` 字/秒 | 结合有效语音时长排查漏标/错位 |
| 英文语速 | `< 0.8` 或 `> 5.5` 词/秒 | `< 0.4` 词/秒 | 中英混排自动按比例平滑插值 |
| 脏字符检测 | 零宽字符 / 孤立换行 / 首尾空白 | 非法 `|` 管道符 | 防 SubFix / Kaldi / CSV 流水线错列 |

更多一线生产口径与验收规范，请参阅附带文档：[《中文 / 方言 ASR 语音质检红线标准》](./docs/asr-qa-standards.zh.md)。

### 本地构建与加载步骤

**方式一：直接使用发布包（无需构建）**：从 GitHub Releases 下载 `labelqa-v0.1.0.zip`，解压后在 `chrome://extensions/` 开启开发者模式，点击**加载已解压的扩展程序**，选择解压出的目录即可。

**方式二：从源码构建**：

1. 克隆仓库并安装依赖：
   ```bash
   npm install
   npm run build
   ```
2. 打开 Chrome 地址栏输入 `chrome://extensions/`，开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择项目下的 `dist/` 目录（或解压后的发布包目录）。
4. 打开任意语音标注页面（如 Label Studio），点击浏览器工具栏 **LabelQA** 图标即可激活悬浮质检胶囊；点击胶囊侧边栏按钮可展开完整历史流水与导出面板。

---

## License / 开源协议

Licensed under the **Apache License 2.0** — see [LICENSE](./LICENSE) for details.

---

## About / 关于维护方

LabelQA is open-sourced for the speech & data annotation engineering community with zero telemetry and zero vendor lock-in.

如果你的团队除了本地工具初筛，还需要**规模化中文/多方言 ASR 人工精标、复杂场景声学清洗与双盲抽检交付**，可以了解维护方团队提供的专业数据标注与质检服务：
[标匠数据（Biaojiang Data）— 人工精标与双盲质检服务](https://biaojiangdata.com/for-clients.html?utm_source=labelqa&utm_medium=ext)
