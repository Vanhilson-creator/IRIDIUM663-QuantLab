# IRIDIUM663 QUANT LAB — Developer Guide

**Subtitle:** Owner & Student Developer Manual for Understanding, Fixing, and Extending the Codebase  
**Application Version / Engines:** `IRIDIUM663-ENGINE-1.1.0` (Futures & CFD) · `IRIDIUM663-EQ-2.0` (US Equities & ETFs)  
**Test Suite Snapshot:** 146 / 146 golden tests passing (offline deterministic suite)  
**Document Date:** December 26, 2026  
**Code Changes Made:** None (strictly read-only audit of the repository)

> **NOTE:** This manual lives outside the application directory as standalone documentation (`developer_guide.md`, `build_guide_pdf.mjs`, and `IRIDIUM663_Developer_Guide.pdf`). Every file path, function name, constant, and formula cites the actual source code inspected during the audit. Whenever something is reconstructed, untested, unfinished, or uncertain, it is explicitly marked with a callout box.

---

# Chapter 1 — What the App Does, with a Screen-by-Screen Tour

**IRIDIUM663 QUANT LAB** is a browser-based quantitative trading research workstation backed by a lightweight local Node.js/Express server. Its job is to let you download historical market data, check that data for errors, design and version rule-based trading strategies, run **deterministic backtests** (replaying historical price bars with the exact same inputs always produces the exact same output), evaluate statistical confidence (like whether a result could be luck), simulate paper replay, and export reports or investor pitch decks.

It does **not** place real brokerage orders. Live feeds and broker fills are strictly read-only (`orderPlacementEnabled: false`).

## 1.1 Three Trading Environments (Desks)

In `src/App.tsx`, `TerminalShell` manages a persistent environment switcher (`envMode`: `'futures' | 'cfd' | 'equity'`, stored under `localStorage` key `iridium663_env_mode`). Switching environments swaps the navigation bar, filters the top market tape strip, and changes the underlying execution rules:

| Desk | Theme Accent | Engine & Pricing Rules | Nav Array (`src/App.tsx`) | Screens |
| :--- | :--- | :--- | :--- | :---: |
| **FUTURES** | Amber (`#FFA028`) | `backtestEngine.ts` — contract multiplier, tick size, same-timestamp dual-contract rolls, CME trade date (17:00 ET) | `NAV_ITEMS` | 12 |
| **CFD** | Cyan (`#38BDF8`) | `backtestEngine.ts` (CFD mode) — bid/ask spread, lot volume validation, margin & stop-out, overnight swap (triple Wed) | `CFD_NAV_ITEMS` | 13 |
| **EQUITIES** | Indigo (`#818CF8`) | `equityBacktestEngine.ts` — raw vs split-adjusted dual basis, dividends, short borrow, SEC/TAF/CAT fees, Rule 4210 margin (no PDT rule) | `EQUITY_NAV_ITEMS` | 15 |

> **GLOSSARY — Backtest:** A simulation that replays historical **OHLCV bars** (Open, High, Low, Close, Volume candles) chronologically as if they were arriving live, recording simulated orders, fills, fees, and account balance over time.

## 1.2 Shared Workstation Chrome (`src/App.tsx`)

Every screen sits inside the same outer shell built by `TerminalShell`:

- **`<GO>` Command Bar:** Keyboard-friendly terminal command box parsed by `parseTerminalCommand` (`src/core/commandParser.ts`) with history (`loadCommandHistory`, `pushCommandHistory`) and shortcut aliases in `COMMAND_ALIAS` (for example `LPAD`, `DATA`, `BTST`, `ANL`, `OPT`, `PORT`, `PROP`, `CAL`, `STRESS`, `JOURNAL`, `PAIRS`, `KILL`).
- **Theme, Density & Font Controls:** Managed by `ThemeProvider` (`src/theme/ThemeContext.tsx`) cycling through `THEME_ORDER` (`src/theme/designTokens.ts`), compact/comfortable spacing, and font mode.
- **Market Tape Strip:** Shows the active dataset and quick-switch buttons filtered to the current desk (`isCfdDatasetByMeta` for CFD, `isEquityDataset` for Equities).
- **Global Kill Switch & Desk Snapshots Modal:** Stops active Web Worker backtests, pauses auto-collectors, and halts Paper Desk replay/polling. It can also save a **Desk Snapshot** to IndexedDB and clear runs/reports/hypotheses across all three desks — while explicitly leaving all downloaded market datasets untouched.
- **Persistent Bottom Status Bar (`StatusBar`):** Displays active dataset, provider label (`Alpaca SIP/IEX`, `Databento`, `Dukascopy`, `MT5 Bridge`, `Yahoo Delayed`, or `Local Synthetic`), `LIVE` / `STALE` / `HISTORICAL` / `SYNTHETIC` mode, holdout lock status (`SEALED` / `VIEWED` / `NONE`), active strategy, latest run ID, timezone, and engine mode.
- **GOLDEN Badge:** Displays the live passed/total count from the in-browser golden test runner (146/146 when all pass).

## 1.3 Screen-by-Screen Tour

### Futures Terminal (`NAV_ITEMS`, 12 Screens)

| Key | Code | Component (`src/views/*`) | What You Do Here |
| :--- | :--- | :--- | :--- |
| F1 | `LPAD` | `OverviewView.tsx` | Launchpad with watchlist, equity panel, blotter, leaderboard, and quick risk ticket (`src/views/overview/*`). |
| F2 | `DATA` | `MarketDataView.tsx` | Pull Yahoo/Databento/Dukascopy/MT5 data (`DataSourcePullBar.tsx`), import CSV, inspect bars, run hygiene, manage auto-collectors and instrument specs (`src/views/data/*`). |
| F3 | `RES` | `ResearchLabView.tsx` | Correlation & hypotheses, return distributions, seasonality/events, pairs & quad research (`src/views/research/*`). |
| F4 | `STRAT` | `StrategiesView.tsx` | Edit legacy JS/Python-style rules or the Unified Strategy Spec (`UnifiedSpecEditorPanel.tsx`), run plain-English AI translation, inspect diffs & version history (`src/views/strategies/*`). |
| F5 | `BTST` | `BacktestsView.tsx` | Configure run parameters, fees, slippage, holdout enforcement, run single/batch matrix backtests, and inspect golden tests (`src/views/backtests/*`). |
| F6 | `ANL` | `AnalyticsView.tsx` | Performance KPIs, ledger & run comparison, Institutional Dashboard heatmaps/distributions, Trade Replay & Journal, Prop Sim, Confidence (PSR/DSR/Bootstrap/MC/WF/Holdout), Evidence Scorecard, and Investor Pitch Deck (`src/views/analytics/*`). |
| F7 | `OPT` | `OptimizationView.tsx` | Grid/parameter optimization, heatmaps, variant DSR tracking, walk-forward windows, and Monte Carlo checks (`src/views/optimization/*`). |
| F8 | `PORT` | `PortfolioView.tsx` | Combine multiple runs into a portfolio to inspect combined equity, correlation, and risk strips (`src/views/portfolio/*`). |
| SUM | `SUM` | `StrategySummaryView.tsx` | Plain-English strategy digest summarizing performance, data honesty, holdout status, and parity checks (`src/views/summary/*`). |
| RPT | `RPT` | `ReportsView.tsx` | Build, inspect, and export HTML tear sheets, standalone pitch decks, and JSON/CSV reports. |
| PPR | `PPR` | `PaperDeskView.tsx` | Replay historical bars bar-by-bar, scan signals, monitor shadow feeds, configure macro blackout rules (FOMC/CPI), and view live SSE feeds (`src/views/paper/*`). |
| SET | `SET` | `SettingsView.tsx` | Display timezone, workspace backup/restore JSON bundle, diagnostics, and desk preferences. |

### CFD Desk Additions (`CFD_NAV_ITEMS`, 13 Screens)

Reuses the shared `STRAT`, `RES`, `ANL`, `OPT`, `PORT`, `SUM`, `RPT`, `PPR`, and `SET` views with `envMode="cfd"`, while replacing the desk/data/backtest front end with `CfdWorkspaceView.tsx` (`src/views/cfd/*`):
- **F1 `DESK` (`CfdDeskTab.tsx`):** CFD overview, spread/swap highlights, and quick actions.
- **F2 `DATA` (`CfdDataTab.tsx`):** Pull bid/ask CFD bars from Dukascopy or local MetaTrader 5 (MT5).
- **F3 `SPECS` (`CfdSpecsTab.tsx` + `useCfdSpecEditor.ts`):** Edit broker specs (contract size, leverage, stop-out %, min/max/step lot, commission, swap long/short, rollover hour, triple-swap day).
- **F4 `BTST` (`CfdBtstTab.tsx`):** CFD backtest runner with spread source (`feed`, `fixed`, `floor`, multiplier) and swap toggles.

### Equities Desk Additions (`EQUITY_NAV_ITEMS`, 15 Screens)

Reuses shared analysis/strategy/report screens with `envMode="equity"`, powered by `EquityDeskView.tsx` (`activeTab` controls 7 equity tabs):
- **F1 `DESK`:** US equities & ETFs command desk.
- **F2 `DATA`:** Download Alpaca SIP/IEX historical bars and corporate actions (splits & dividends).
- **F3 `SPECS`:** Share specs, shortability, and HTB (hard-to-borrow) fee settings.
- **UNI `UNI`:** Watchlists, universe builder, and portfolio risk rules.
- **F4 `BTST`:** Single-symbol and portfolio equity backtester (now saves runs through `equityRunAdapter.ts` so Dashboard, PSR/DSR, Holdout, Pitch Deck, and Exports all work identically to futures runs).
- **JRN `JRN`:** Read-only Alpaca fill journal comparing actual broker fills against expected simulated fills.
- **F11 `LIVE`:** Read-only Alpaca live bar stream (Server-Sent Events) with explicit `SIP` / `IEX` / `DELAYED` labels.

> **NOTE:** In `src/App.tsx` (lines 1485–1498), when `envMode === 'equity'`, `OptimizationView`, `PortfolioView`, `StrategiesView`, `ResearchLabView`, `PaperDeskView`, and `SettingsView` are rendered **without** an explicit `envMode="equity"` prop (unlike `StrategySummaryView`, `AnalyticsView`, and `ReportsView`). Check that behavior if you customize those views specifically for equities.

---

# Chapter 2 — Tech Stack: Every Library, What It Does, and Why

Every runtime and build dependency below comes directly from `package.json`. There is no separate database server (like Postgres or MongoDB) and no user-account auth service — persistence happens locally in the browser (`IndexedDB` + `localStorage`) plus JSON/NDJSON file caches on the Node.js server.

| Package | Version | Category | What It Does & Why It Was Chosen |
| :--- | :--- | :--- | :--- |
| `react` / `react-dom` | `19.0.1` | UI Framework | Component tree and hooks driving the 3 desks (`src/App.tsx`, `src/views/*`). Widely known, fast reconciliation. |
| `vite` | `8.3.0` | Build / Dev Bundler | Compiles TypeScript/JSX and bundles the browser app into `dist/`. In dev, mounted as middleware inside `server.ts`. |
| `typescript` | `7.0.2` | Type System | Catches financial field mismatches (for example `BacktestRunSummary` vs `EquityBacktestResult`) before runtime (`npm run lint` runs `tsc --noEmit`). |
| `tailwindcss` / `@tailwindcss/vite` | `4.3.3` | Styling | Utility-first CSS classes directly in JSX so the terminal stays compact, themeable, and avoids separate per-view CSS files. |
| `express` | `4.21.2` | HTTP Server | Hosts `/api/*` proxy routes (hiding API keys from the browser), SSE live streams, and static files in production (`server.ts`). |
| `tsx` | `4.21.0` | TS Script Runner | Runs `server.ts` in dev (`"dev": "tsx server.ts"`) and executes the offline golden test suite (`scripts/run-golden-tests.ts`). |
| `dotenv` | `17.2.3` | Env Config | Loads `.env` variables (`GEMINI_API_KEY`, `DATABENTO_API_KEY`, `APCA_API_KEY_ID`, etc.) into `process.env` on the server only. |
| `@google/genai` | `3.12.0` | AI Translation | Used **only** in `server/strategyTranslateService.ts` (`ai.interactions.create`, model `gemini-helium`, `store: false`) to turn plain English into structured strategy JSON fields. Never runs backtests or writes executed code. |
| `dukascopy-node` | `1.52.0` | Market Data | Pulls free historical CFD/FX **bid** and **ask** bar series from Dukascopy inside `server.ts`. |
| `lightweight-charts` | `5.4.0` | Financial Charts | TradingView's canvas-based candlestick/line chart library for OHLCV bars and trade markers — smooth even with thousands of bars. |
| `recharts` | `3.11.3` | Statistical Charts | React SVG charting library for equity curves, histograms, drawdown underwater charts, heatmaps, and summary visuals. |
| `lucide-react` | `0.546.0` | Icons | Crisp monochrome SVG icons (`OctagonX`, `Menu`, `X`, etc.) without bundling image files. |

## 2.1 Supporting Runtimes & Bridges (Not in `package.json`)

- **Web Worker (`src/workers/quantWorker.ts`):** Runs heavy CPU jobs (`run_backtest`, `run_optimization`, `run_bootstrap`, `run_monte_carlo`) off the browser's main UI thread so the screen stays responsive and jobs can be cancelled mid-run (`cancel`).
- **Python Bridges (`scripts/`):** Optional local helpers spawned by `server.ts` with `shell: false` and explicit timeouts:
  - `scripts/mt5_pull.py` (203 lines) — talks to a local Windows MetaTrader 5 terminal to fetch symbols, broker contract specs, and historical bars.
  - `scripts/databento_live_bridge.py` (132 lines) — connects to Databento's live TCP/TLS stream and relays bars over stdout to the Express SSE endpoint.
- **Production start:** `"start": "tsx server.ts --prod"` runs the server through `tsx`. The `--prod` flag makes `server.ts` serve the built `dist/` folder, and works the same on Windows. Run `npm run build` first.

> **GLOSSARY — Server-Sent Events (SSE):** A simple one-way HTTP connection where the server keeps pushing text events (`data: {...}\n\n`) to the browser in real time. IRIDIUM663 uses SSE for live Databento/MT5 feeds, Alpaca live streams, and Alpaca multi-month download progress bars.

---

# Chapter 3 — Architecture Diagram and Folder Map

The app uses a **browser-heavy, thin-server** architecture. All simulation math, storage of user runs, and statistical analytics live in TypeScript inside the browser. The Express server (`server.ts`) exists only for three things: (1) keeping API keys secret, (2) bypassing browser CORS limits when talking to market-data APIs, and (3) caching big raw downloads to disk or spawning local Python bridges.

```diagram:architecture
title: IRIDIUM663 High-Level System Architecture
```

*(Text fallback: Browser [React UI (App.tsx, Views) + WorkspaceContext + Web Worker (quantWorker.ts) + IndexedDB v2 / localStorage] ↔ HTTP REST & SSE ↔ Express Server [server.ts: PORT 3000, HOST 127.0.0.1] ↔ External APIs [Databento, Alpaca, Yahoo, Dukascopy, Gemini] + Local Python Bridges [mt5_pull.py, databento_live_bridge.py] + Disk Caches [.databento-cache, .alpaca-cache, .dukascopy-cache].)*

## 3.1 Folder Map

| Path | Key Files & Purpose |
| :--- | :--- |
| `/` (root) | `package.json`, `vite.config.ts`, `metadata.json`, `.env.example`, `server.ts` (743 lines — Express entry point, all `/api/*` routes, Vite dev middleware). |
| `/server/` | Server-only integrations that hold secrets: `databentoService.ts` (609 lines), `alpacaService.ts` (561 lines), `alpacaLiveAndFills.ts` (354 lines), `liveFeedService.ts` (604 lines), `strategyTranslateService.ts` (155 lines). |
| `/scripts/` | `run-golden-tests.ts` (154 lines — CLI runner for all 146 offline tests), `mt5_pull.py` (203 lines), `databento_live_bridge.py` (132 lines). |
| `/src/` | `App.tsx` (1,912 lines — shell, nav, tape strip, kill switch), `context/WorkspaceContext.tsx`, `types/quant.ts`, `theme/designTokens.ts`, `theme/ThemeContext.tsx`. |
| `/src/components/` | Reusable terminal chrome (`terminal/StatusBar.tsx`, `terminal/ShortcutsOverlay.tsx`), charts, tables, and shared widgets. |
| `/src/views/` | One top-level view per screen plus subfolders: `overview/`, `data/`, `research/`, `strategies/`, `backtests/`, `analytics/` (including `analytics/pitch/`), `optimization/`, `portfolio/`, `summary/`, `paper/`, `cfd/`. |
| `/src/workers/` | `quantWorker.ts` (133 lines) — off-main-thread execution for backtests, optimization sweeps, bootstrap, and Monte Carlo. |
| `/src/core/` | Deterministic engines & data pipelines (~40,477 total lines across `src/core/` & `src/core/analytics/`): `backtestEngine.ts` (2,223 lines), `equityBacktestEngine.ts` (1,663 lines), `equityRunAdapter.ts` (813 lines), `strategies.ts` (1,237 lines), `strategyPresets.ts` (1,000 lines), `strategySpec.ts` (858 lines), `strategySpecCompiler.ts` (520 lines), `strategyTranslator.ts` (426 lines), `dataGate.ts` (566 lines), `dataHygiene.ts` (422 lines), `storage.ts` (479 lines), `math.ts`, plus 16 golden test modules. |
| `/src/core/analytics/` | Pure statistical modules: `dailyReturns.ts`, `stats.ts`, `returnRatios.ts`, `drawdown.ts`, `tradeMetrics.ts`, `tradeQuality.ts`, `normal.ts`, `sharpeConfidence.ts`, `resampling.ts`, `robustnessTests.ts`, `regimeAndWalkForward.ts`, `rolling.ts`, `timeBreakdowns.ts`, `evidenceScorecard.ts`, `holdoutLock.ts`, `pitchDeckBuilder.ts`, `tearSheetExport.ts`, `strategySummaryBuilder.ts`. |

## 3.2 Where Data Is Stored

Understanding *where* each piece of data lives prevents accidental data loss and explains why backups have two halves (browser vs server):

1. **IndexedDB (`iridium663_quant_lab_db`, version `2` in `src/core/storage.ts`):** Stores large binary/JSON blobs that would overflow `localStorage`:
   - `dataset_bars` (key: `datasetId`) — full OHLCV bar arrays.
   - `run_artifacts` (key: `runId`) — order events, fills, trades, equity curves, signals, and decision logs.
   - `desk_snapshots` (key: `id`) — saved workspace checkpoints from the Global Kill Switch modal.
2. **Browser `localStorage` (13 key families):** Stores fast, small metadata:
   - `iridium663_workspace_meta_v1` (datasets index, instruments, strategies, run summaries, experiments, reports, hypotheses, settings)
   - `iridium663_env_mode` (active desk: futures/cfd/equity)
   - `iridium663_trade_journal_v1`, `iridium663_auto_collectors_v1`, `iridium663_collector_log_v1`
   - `iridium663_holdout_locks_v1` (sealed/unsealed holdout records & audit log)
   - `iridium663_confidence_results_v1` (cached bootstrap/MC/WF results)
   - `iridium663_paper_sessions_v1`, `iridium663_evidence_thresholds_v1`, `iridium663_paper_checklist_v1`
   - `iridium663_pitch_meta_v2`, `iridium663_chart_settings_v1`, `iridium663_chart_drawings_*`
3. **Server Disk Caches (project root):** Keep expensive or slow API downloads across restarts so you do not pay twice:
   - `.databento-cache/` (`manifest.json` + `.ndjson` bar files)
   - `.alpaca-cache/` (`manifest.json` + `.json` bar/action files)
   - `.dukascopy-cache/` (bid/ask cache files)

> **GLOSSARY — IndexedDB vs `localStorage`:** Both are built into your web browser. `localStorage` is a tiny synchronous key-value notepad (~5 MB limit) good for settings and indexes. IndexedDB is an asynchronous browser database that can store hundreds of megabytes of price bars and trade logs.

---

# Chapter 4 — Build History: Phases, Major Decisions, and Bugs Fixed

> **RECONSTRUCTED:** There is **no `.git` directory** in this workspace (`git log` returns `fatal: not a git repository`). Therefore, the timeline below is **reconstructed** from golden test suite IDs, file comments, engine version constants (`IRIDIUM663-ENGINE-1.1.0`, `IRIDIUM663-EQ-2.0`), and the saved implementation plan — not from commit timestamps.

## 4.1 Reconstructed Development Phases

| Phase | Evidence in Repo | What Was Built |
| :---: | :--- | :--- |
| **1. Core Futures Engine** | `goldenTests.ts` (`GT-01..12`, `GT-ORB-01..12`) | Deterministic event-driven futures simulator, next-bar-open fills, stop-first ambiguous bars, commission/exchange/slippage costs, Opening Range Breakout (ORB) rules, and initial UI shell. |
| **2. CFD & Dukascopy Desk** | `GT-CFD-01..07`, `GT-DATA-01..07`, `GT-DKS-01..05` | Dual bid/ask Dukascopy pulls, MT5 bridge, CFD lot-size validation, margin & `STOP_OUT` liquidation, overnight swap with triple Wednesday night, and CSV import checks. |
| **3. Analytics & Statistical Rigor** | `analytics/goldenTests.ts` (`GT-AN-01..10`), `phase5GoldenTests.ts` (`GT-AN-11..21`), `phase6GoldenTests.ts` (`GT-AN-22..32`) | Canonical daily returns (`cme_trade_date`), Sharpe/Sortino/Calmar/SQN/Ulcer, PSR/DSR (Bailey & López de Prado), deterministic seeded bootstrap & Monte Carlo, cost stress matrix, concentration, prior-only volatility terciles, walk-forward efficiency, sealed holdout lock, Evidence Scorecard, Tear Sheet HTML, and Investor Pitch Deck. |
| **4. Databento, Data Quality & Reliability** | `GT-DB-01..06`, `GT-DQ-01..05`, `GT-LF-01..05`, `GT-REL-01..06` | Paid Databento NDJSON parser (`1e-9` fixed-point prices) with spending cap, DST-aware New York/Chicago calendars, read-only Pre-Backtest Data Gate, live SSE `LiveBarBuilder` & `ClosedBarSignalGate`, gap backfill planner, and full-equity/cost-once reconciliation. |
| **5. US Equities & ETFs (Stages A–C)** | `GT-EQ-01..20` (`alpacaGoldenTests`, `equityExecutionGoldenTests`, `equityStageCGoldenTests`) | Alpaca SIP/IEX downloader, corporate actions (splits, cash-in-lieu, dividends), HTB borrow accrual, SEC/TAF/CAT sell-only fees, Rule 4210 margin (2x overnight / 4x intraday, NO $25k PDT rule), NYSE/Nasdaq 13:00 ET early closes, portfolio equity runner, read-only fill reconciliation, and live SSE allowlist. |
| **6. Targeted Audit Fixes** | `targetedFixesGoldenTests.ts` (`GT-FIX-01..04`) | Enforced sealed holdout on equity single-symbol & portfolio backtests; saved equity runs through `equityRunAdapter.ts` for full parity with futures; enabled Rule Builder/custom strategies & adjustable ORB on equities; enforced same-timestamp dual-contract roll pricing. |
| **7. Unified Strategy Format & AI Editor** | `GT-SPEC-01..05`, `GT-PRE-01..10`, `GT-TRN-01..06`, `GT-VER-01..04` | Single editable `UnifiedStrategySpec` across presets and custom strategies, 8 new missing presets (legacy EMA crossover intact), exit-mode selector (`target_only`, `eod_flatten_only`, `target_or_eod`), server-side Gemini plain-English translator (`store: false`, vague/unsupported detection, allow-listed patch applier), immutable version history with side-by-side diff & Undo, and DSR variant logging for every tested version. |

## 4.2 Major Architectural Decisions & Why

1. **Integer-cent ledger (`toCents` / `fromCents`):** JavaScript floating-point math produces tiny errors like `0.1 + 0.2 = 0.30000000000000004`. `backtestEngine.ts` stores cash, fees, swap, and gross P&L in integer cents and checks `Math.abs(equityDiffCents) <= 1` and `costsChargedOnce` at the end of every run.
2. **No silent look-ahead:** Signals execute on `next_bar_open` by default, breakeven/trailing stops only activate for the *next* bar after the current bar is checked, `bars` passed to strategies is `Object.freeze(...)`, and futures indicator history is difference-adjusted only backward from each roll timestamp.
3. **Strict separation of AI and execution:** Rather than asking an LLM to write JavaScript strategy code, `POST /api/strategies/translate` translates plain English into structured fields of `UnifiedStrategySpec`. Only the human clicking confirm applies a patch, and the backtest engine executes deterministically with zero LLM calls.
4. **No silent data repair in the Data Gate:** `runPreBacktestDataGate` is read-only — it warns or stops instead of silently deleting bad bars or guessing missing roll prices. Opt-in repair lives separately in `src/core/dataHygiene.ts`.

## 4.3 Real Bugs Found & How They Were Fixed

- **Equity holdout leak & isolated runs (`GT-FIX-01`, `GT-FIX-02`):** Previously, equity runs did not consistently enforce the sealed holdout and weren't persisted in the exact `BacktestRunSummary` format used by futures. Fixed by filtering holdout bars *before* backward adjustment/indicators and introducing `equityRunAdapter.ts`.
- **Single-price / gap-contaminated futures rolls (`GT-FIX-04`, `GT-REL-01`):** A futures roll where the market moved between the old contract's last bar and the new contract's first bar could mix market move with roll spread. Fixed in `validateAndBuildRollSchedule` by requiring both contract prices at the **same timestamp** and failing loudly if either leg is missing.
- **EMA Trend Pullback naming mismatch:** A legacy preset named EMA Trend Pullback actually implemented a dual EMA crossover. Rather than silently breaking existing results, the legacy preset was kept intact and a true pullback preset (`EMA Trend Pullback (Unified)`) was added.
- **Stage 4 test fixture mismatch (`GT-VER-04`):** During final Stage 4 verification, `strategyVersioningStage4Tests.ts` initially had a TypeScript error (`datasetVersion` not on `BacktestRunSummary`) and `GT-VER-04` failed because `holdoutPct: 20` on 12 bars rounded to only 2 excluded bars and checked `res.run` instead of `res.summary`. Fixed to use valid `BacktestRunSummary` fields, `holdoutPct: 50`, and `res.summary.totalBars === 6`.
- **Subtle remaining inconsistency (still open!):** In `src/core/analytics/stats.ts`, `resolvePeriodsPerYear` defaults futures/equities to **`252`**, while `src/core/backtestEngine.ts` line 2151 explicitly passes **`250`** for futures daily return stats. Both are intentional/tested in their respective modules, so do not change one without checking `GT-AN-13` and `GT-AN-28`.

---

# Chapter 5 — End-to-End Data Flow: Following One Real Trade

To see how all files fit together, let's trace **one simulated futures long trade** on `ES` (E-mini S&P 500, multiplier `$50/point`, tick `0.25` = `$12.50/tick`) from raw download all the way to the Analytics screen.

```diagram:dataflow
title: One Real Trade — End-to-End Pipeline
```

*(Text fallback: 1. Download via server.ts -> 2. Disk Cache (.databento-cache / .alpaca-cache) -> 3. Browser IndexedDB (dataset_bars) -> 4. Pre-Backtest Data Gate + Holdout Split -> 5. Web Worker (quantWorker.ts -> backtestEngine.ts) -> 6. Fill, Bracket, Costs & Integer-Cent Reconciliation -> 7. Canonical Daily Returns & Analytics (dailyReturns.ts, sharpeConfidence.ts) -> 8. IndexedDB run_artifacts + localStorage summary + React AnalyticsView.)*

## 5.1 Step-by-Step Trace

1. **Download & Parse (`server.ts` → `server/databentoService.ts`):**  
   You click download in `DataSourcePullBar.tsx`. The browser sends `POST /api/databento/download` (only after `POST /api/databento/estimate` and your explicit `confirmed: true`). The server verifies `DATABENTO_MAX_COST_USD`, calls Databento with Basic auth, caches `.ndjson` files in `.databento-cache/`, parses fixed-point `1e-9` prices, tags contract roll symbols, and returns clean bars to the browser.
2. **Persist to Browser (`src/core/storage.ts`):**  
   The dataset summary (symbol, provider, fingerprint, roll events, downloaded timestamp) is written to `localStorage` (`iridium663_workspace_meta_v1`). The bar array itself is saved in IndexedDB store `dataset_bars` keyed by `datasetId`.
3. **Optional Hygiene vs Mandatory Data Gate:**  
   Yahoo/auto-collector bars may optionally pass through `cleanAndRepairBars` (`src/core/dataHygiene.ts`). Before *any* backtest starts, `runPreBacktestDataGate` (`src/core/dataGate.ts`) runs read-only checks for duplicate timestamps, bad OHLC (`high < low`), off-tick prices, NaN/non-positive values, and missing roll legs.
4. **Holdout Sealing (`filterBarsExcludingHoldout`):**  
   If a sealed Holdout Lock exists in `iridium663_holdout_locks_v1` for that dataset, the final `holdoutPct%` of bars is sliced off **before** the simulation loop begins. Those bars cannot be read by indicators, warmup, or trades.
5. **Dispatch to Web Worker (`src/workers/quantWorker.ts`):**  
   Clicking **Run** posts a `run_backtest` message containing the bars, instrument spec, strategy version, and config so the browser UI stays responsive while the loop runs.
6. **Signal on Bar `i` (`src/core/backtestEngine.ts` lines 1876–2001):**  
   On bar `i` (say close = `5000.00`), the strategy function (either compiled safely from `version.spec` via `compileUnifiedStrategySpec`, or legacy JS) sees `Object.freeze(adjustedBars.slice(0, i + 1))`. It returns `{ action: 'buy', quantity: 1, stopLossPoints: 4, takeProfitPoints: 8, tag: 'ORB_LONG' }`. With default `executionTiming: 'next_bar_open'`, the engine pushes a `PendingOrder` — it does **not** fill at bar `i`'s close.
7. **Fill on Bar `i+1` Open (`executeOrder` → `openPositionLeg`):**  
   Bar `i+1` opens at `5000.25`. Assuming 1 tick adverse slippage (`0.25`), the buy fills at **`5000.50`**. The engine deducts entry fees from integer-cent cash (say `$2.00` commission + `$1.30` exchange fee = `330¢`), records `entrySlippageCents` (`1250¢`), and anchors the brackets from the **actual fill price**: Stop = `4996.50`, Target = `5008.50`.
8. **Exit Check on Bar `i+k` (`Step 2`, lines 1615–1731):**  
   Suppose bar `i+4` reaches `high = 5009.00` and `low = 5001.00`. Only the target hits. `closePositionLeg` fills the exit at `5008.50` (minus exit slippage if configured for market exits; target limit checks use `targetFillPrice`). Gross P&L = `(5008.50 - 5000.50) * $50 = +$400.00` (`40000¢`). Minus round-turn fees `$6.60` (`660¢`), Net P&L = **`+$393.40`** (`39340¢`), and R-multiple = `$393.40 / ($4.00 * $50) = +1.967R`.
9. **Reconciliation & Daily Returns (lines 2045–2153):**  
   After the last bar, the engine verifies `cashCents == initialCapital + grossRealised - totalFees + totalSwap` (±1¢) and `costsChargedOnce`. `computeDailyReturnStats` (`src/core/analytics/dailyReturns.ts`) groups the bar-by-bar equity curve by `cme_trade_date` (rolling at 17:00 ET) so every strategy variant shares one identical daily return series for PSR and DSR.
10. **Save & Render:**  
    `WorkspaceContext` stores the compact `BacktestRunSummary` in `localStorage` and the full `artifacts` (`trades`, `fills`, `orderEvents`, `equityCurve`, `signals`, `decisionLog`) in IndexedDB `run_artifacts`. `AnalyticsView.tsx` reads both to draw the equity curve, trade list, PSR/DSR panel, Evidence Scorecard, and Pitch Deck.

---

# Chapter 6 — Core Engines: Fills, Costs, Rolls, Holdout, Equities, and Data Checks

This chapter explains the deterministic rules that protect backtest results from fake profits.

## 6.1 Futures & CFD Execution Loop (`src/core/backtestEngine.ts`, 2,223 lines)

Each bar `i` inside `ENGINE_VERSION = 'IRIDIUM663-ENGINE-1.1.0'` runs strictly in this order:

| Step | Lines | Exact Responsibility |
| :---: | :---: | :--- |
| **0** | 1386–1411 | **CFD Swap:** Accrue overnight swap via `countRolloverNights` across `rolloverTimeServer` UTC (triple swap on `tripleSwapDayIndex`, normally Wednesday). |
| **0b** | 1413–1418 | **CFD Stop-Out:** Liquidate pending `STOP_OUT` triggered on the prior bar at current `bar.open`. |
| **Roll** | 1425–1524 | **Futures Contract Roll:** Cancel stale working orders; difference-adjust *prior* `adjustedBars` by `priceDiff = newPrice - oldPrice`; close old leg at `oldPrice`, reopen new leg at `newPrice` (charging costs on both legs); shift active stop/target brackets by `priceDiff`. |
| **1** | 1529–1540 | **Next-Bar-Open Market Orders:** Fill queued `pendingOrders` at `bar.open` (+ CFD spread for buys, + adverse slippage). |
| **1b** | 1542–1612 | **Working Limit & Stop Orders:** Check Time-In-Force expiry (`expiresAtBarIndex`). Gap-through buy/sell limits get price improvement at `bar.open`; gap-through stops fill at the *worse* `bar.open`. |
| **2** | 1614–1828 | **Intrabar Management:** Update MAE/MFE; check stop & target (gap-through stop fills at `bar.open`). Ambiguous same-bar both-hit defaults to **`stop_first`** (`ambiguousBarRule`). Only *after* confirming the bar stays open may it arm **breakeven** (with `breakevenOffsetTicks`), fire **partial exits**, ratchet **trailing stop** (never loosens, effective *next* bar), or trigger **`maxHoldingBars`** time exit. |
| **3** | 1830–1872 | **Risk Gates:** Check `maxDailyLoss` (liquidate + halt rest of day), macro blackout flatten windows (e.g., FOMC), and CFD margin level (`checkStopOutAtPrice`). |
| **4** | 1874–2011 | **Strategy Call:** After `warmupBars`, pass `Object.freeze(adjustedBars.slice(0, i + 1))` to `strategyFn`. Validate CFD lot volume (`validateCfdVolume`), emit `orderEvents` (`created` → `submitted` → `working`/queued). |
| **5** | 2013–2038 | **Equity Snapshot:** Record cash, realised P&L, unrealised P&L (CFD shorts marked at `bar.close + barSpread`), drawdown, position quantity, and buy-and-hold benchmark equity. |

> **GLOSSARY — Ambiguous Bar (`stop_first`):** With only OHLC data (no tick-by-tick order inside a candle), if a bar's Low hits your stop *and* its High hits your target, nobody knows which happened first. Defaulting to `stop_first` assumes the worst case so backtests don't flatter themselves.

### Short Excerpt — Integer-Cent Reconciliation (`backtestEngine.ts`, lines 2050–2080)

```ts
const expectedCashCents =
  toCents(config.initialCapital) + realisedPnlGrossCents - totalCostsCents + totalSwapCents;
const expectedFinalEquityCents =
  toCents(config.initialCapital) + closedNetCents + openUnrealisedCents + otherCashItemsCents;
const costsChargedOnce = Math.abs(fillFeeSumCents - accountedFeeSumCents) <= 1;
const reconciliationPassed =
  Math.abs(equityDiffCents) <= 1 && Math.abs(cashDiffCents) <= 1 && costsChargedOnce;
```

Notice the **one-cent tolerance** (`<= 1`) and the **`costsChargedOnce`** invariant ensuring every fill fee appears once in either closed trade fees or open entry fees.

## 6.2 Futures Roll Pricing & Sealed Holdout

```diagram:roll_holdout
title: Same-Timestamp Futures Roll & Sealed Holdout Boundary
```

*(Text fallback: Left: Back-adjusted indicator history shifts older bars by +priceDiff while fills stay on unadjusted contract prices; at roll timestamp t_roll, oldPrice and newPrice MUST both exist at t_roll or validateAndBuildRollSchedule halts the run. Right: Sealed Holdout Cutoff separates In-Sample/Validation bars (accessible to engine) from the final holdoutPct% Holdout bars (sliced off before indicators, adjustment, and trades).)*

- **Roll Rule (`validateAndBuildRollSchedule`):** At a futures roll timestamp, the engine requires **both** the expiring contract's price (`oldPrice`) and the new contract's price (`newPrice`) at the **exact same timestamp**. If either price is missing, the run stops immediately with an error instead of inventing a fill or mixing a market move into the roll spread (`GT-REL-01`, `GT-FIX-04`).
- **Holdout Enforcement Asymmetry (Important Caveat!):**  
  Both engines enforce sealed holdout locks (`filterBarsExcludingHoldout` in `backtestEngine.ts`; pre-adjustment slicing in `equityBacktestEngine.ts`). However, the **saved summary schema differs**:
  - **Equities** persist boolean `holdoutEnforced` and numeric `holdoutExcludedCount` directly on the returned object and `BacktestRunSummary`.
  - **Futures / CFD** record holdout enforcement inside `metrics.healthReport` (`holdoutEnforced`, `holdoutExcludedCount`), `metrics.warnings`, and `decisionLog` (`backtestEngine.ts` lines 2138–2159) rather than top-level summary fields. Check both places when writing new audit UI!

## 6.3 US Equities & ETFs Engine (`src/core/equityBacktestEngine.ts`, 1,663 lines)

`EQUITY_ENGINE_VERSION = 'IRIDIUM663-EQ-2.0'` models stock-specific mechanics that futures engines ignore, and `src/core/equityRunAdapter.ts` (813 lines) converts its output into the exact `BacktestRunSummary` + `artifacts` structure used by Dashboard, PSR/DSR, Pitch Deck, and Exports.

```diagram:equity_dual_basis
title: Equity Engine Dual Price Basis (Raw vs Backward-Adjusted)
```

*(Text fallback: Corporate actions [splits + dividends] produce a cumulative adjustment factor. Indicators & custom_code strategy receive backward-adjusted bars so a 4:1 split doesn't look like a -75% crash. Orders, fills, stops, $5 min-price filter, and sizing convert back via toRawPx = adjPx / factor and execute on RAW traded prices.)*

- **Corporate Actions (`GT-EQ-06..08`):** Forward splits multiply shares and divide cost basis (zero fake P&L); reverse splits round down to whole shares and pay cash-in-lieu; cash dividends credit longs and charge shorts dividend-in-lieu on **ex-date** (flagged limitation: real brokerages settle on pay-date).
- **Short Borrow & Shortability (`GT-EQ-09`):** Daily HTB borrow accrual (`annualRate / 365 * shortNotional * days`) plus non-shortable rejection using Alpaca's current snapshot (flagged limitation: not point-in-time historical).
- **US Regulatory Sell-Only Fees (`GT-EQ-11`):** Models **SEC**, **TAF**, and **CAT** fees on sell orders only, plus bid/ask spread and slippage.
- **Rule 4210 Margin — NO $25k PDT Rule (`GT-EQ-15`):** `computeRule4210Margin` enforces 2× overnight and 4× intraday buying power with **explicit `pdtRuleApplied: false`**, so small-account day-trading research isn't artificially blocked.
- **Liquidity, Halts & Early Closes (`GT-EQ-13..14`):** Zero-volume bars act as trading halts (no fill); volume participation limits cause partial or missed fills; `usEquityCalendar.ts` enforces NYSE/Nasdaq holidays and **13:00 ET early closes** (e.g., Black Friday) when flattening EOD.
- **Adjustable ORB (`equityBacktestEngine.ts` lines 1444–1542):** Supports `orbMinutes`, `touch_stop` vs close breakout, dollar/bps offset buffers, `opposite_range` / `range_mult` / percent stops, R-multiple targets, entry cutoff before close, and optional EOD flatten.
- **Reconciliation (lines 1590–1659):** Checks `Math.abs(diffDollars) < 0.01` across starting capital, closed gross P&L, open unrealised P&L, dividends/cash-in-lieu, commissions, reg fees, and borrow costs.

## 6.4 Unified Strategy Format & Safety (`strategySpec.ts`, `strategySpecCompiler.ts`)

Every Stage 2 preset and custom unified strategy uses the same editable `UnifiedStrategySpec` object with five groups: **Setup & Filters** (session, weekdays, time window, trend, volume, volatility), **Entry** (trigger, order type, expiry, direction), **Management** (stop, target, partial exits, breakeven, trailing, time exit, scaling, and `exitMode`: `'target_only' | 'eod_flatten_only' | 'target_or_eod'`), **Risk** (risk/trade, size, max trades/day, daily loss limit, consecutive-loss lockout), and **Costs** (fees, spread, slippage). When `version.spec` exists, `backtestEngine.ts` compiles it deterministically via `compileUnifiedStrategySpec` — **zero `new Function` calls**.

## 6.5 Pre-Backtest Data Gate vs Opt-In Data Hygiene

| Module | Behavior | Blocks / Flags |
| :--- | :--- | :--- |
| `src/core/dataGate.ts` (`runPreBacktestDataGate`) | **Read-only** (never edits bars). Runs before every backtest. | **Blocks:** duplicate timestamps, non-monotonic order, NaN/non-positive prices, invalid OHLC (`high < low`), off-tick prices, missing roll leg prices. **Warns:** unexpected gaps, unexplained non-roll jumps ≥ 5%, DST/session mismatches. |
| `src/core/dataHygiene.ts` (`cleanAndRepairBars`, `mergeIncrementalBars`) | **Opt-in** cleaning tool used for noisy Yahoo/auto-collector pulls. | Deduplicates overlapping polls, aligns timestamps, reports quality stats, and **flags suspect spikes without deleting them** by default. |

---

# Chapter 7 — Every Metric: Formula, Plain-English Meaning, Worked Example, and Location

This chapter documents every performance, drawdown, trade-quality, statistical confidence, robustness, and scorecard metric implemented in `src/core/analytics/`.

## 7.1 Canonical Daily Return Series (`src/core/analytics/dailyReturns.ts`)

Before computing Sharpe, PSR, or DSR, raw bar-by-bar equity is collapsed into **one daily return per trading day**:
- **Futures (`assetClass === 'futures'`):** Grouped by **`cme_trade_date`**, rolling at **17:00 America/New_York** (DST-aware) so Sunday evening Globex bars belong to Monday's trade date.
- **CFD / Equity / ETF:** Grouped by **`utc_date`** (equities also align to 252 trading days/year in adapters).

> **WARNING — `250` vs `252` Annualization:** `resolvePeriodsPerYear` in `src/core/analytics/stats.ts` defaults futures/equities/ETFs to **`252`** (and returns **`null`** for CFDs until the user explicitly chooses a number — no silent default!). Meanwhile, `src/core/backtestEngine.ts` line 2151 explicitly passes `periodsPerYear: 250` for futures `dailyReturnStats`. Keep this distinction in mind when comparing annualized numbers across modules.

## 7.2 Shared Sample Numbers Used in Worked Examples

- **5 closed trades (`$100` planned risk each):** `+$400, -$150, +$300, -$100, +$250` → R-multiples: `+4.0R, -1.5R, +3.0R, -1.0R, +2.5R`.
- **5-day equity curve (starting capital `$10,000`):** `10,000 → 10,200 → 9,996 → 10,196 → 10,500`.
  - Simple daily returns `r_t = (E_t - E_{t-1}) / E_{t-1}`: `+2.000%, -2.000%, +2.001%, +2.982%` (mean = `+1.246%`, sample std = `2.213%`, `N = 4`).

## 7.3 Core Statistical Primitives (`src/core/analytics/stats.ts`)

| Metric / Function | Exact Formula | Plain-English Meaning |
| :--- | :--- | :--- |
| `mean(x)` | `(1/n) · Σ x_i` | Average value. |
| `sampleVariance(x)` | `(1/(n-1)) · Σ (x_i - μ)²` | Average squared spread around the mean (Bessel-corrected `n-1`). |
| `sampleStd(x)` | `√sampleVariance(x)` | Typical distance from the average, in the same units as `x`. |
| `downsideDeviation(r, target)` | `√( (1/n) · Σ min(0, r_i - target)² )` | Volatility of *bad* returns below `target` (divides by all `n` observations, per Sortino convention). |
| `percentileLinear(x, p)` | Type-7 linear interpolation (`idx = p·(n-1)`) | Value below which `p%` of observations fall (matches Excel `PERCENTILE.INC`). |
| `sampleSkewness(x)` | `[n / ((n-1)(n-2))] · Σ ((x_i - μ)/s)³` | Asymmetry (`n ≥ 3`). Positive = big rare winners; negative = big rare crashes. |
| `sampleExcessKurtosis(x)` | `[n(n+1)/((n-1)(n-2)(n-3))] · Σ z⁴ - [3(n-1)²/((n-2)(n-3))]` | Tail fatness relative to a bell curve (`n ≥ 4`). Normal = `0` (**non-excess** kurtosis = `excess + 3`). |
| `equityToSimpleReturns(E)` | `r_t = (E_t - E_{t-1}) / E_{t-1}` | Period-over-period percentage equity change. |

## 7.4 Return & Risk-Adjusted Ratios (`src/core/analytics/returnRatios.ts`)

| Metric (`function`) | Formula | Plain English | Worked Example |
| :--- | :--- | :--- | :--- |
| **CAGR** (`computeCagr`) | `((accountSize + netProfit) / accountSize)^(1/years) - 1` | Smoothed yearly growth rate. Returns `null` if `accountSize` unset (no default). | `$10k → $10.5k` in 0.5 yr: `(1.05)^2 - 1 = +10.25%/yr`. |
| **Ann. Volatility** (`computeAnnualizedVolatility`) | `sampleStd(r) · √(periodsPerYear)` | Yearly wiggle of returns. Returns `null` for CFD if `periodsPerYear` unset. | `0.02213 × √(252) = 35.12%/yr`. |
| **Sharpe Ratio** (`computeSharpe`) | `((mean(r) - rf) / sampleStd(r)) · √(periodsPerYear)` | Return earned per unit of total volatility. | `(0.01246 / 0.02213) × √(252) = 8.94` (tiny 4-day sample — illustrates why small `T` is misleading!). |
| **Sortino Ratio** (`computeSortino`) | `((mean(r) - target) / DD(target)) · √(periodsPerYear)` | Like Sharpe, but only penalizes *downside* volatility below `target`. | Only `-0.02` is negative: `DD = √(0.0004/4) = 0.01`. Sortino = `(0.01246/0.01)×√(252) = 19.77`. |
| **Calmar Ratio** (`computeCalmar`) | `CAGR / (maxDrawdownPct / 100)` | Annual return divided by worst peak-to-trough drop. | `0.1025 / 0.02 = 5.13`. |
| **Recovery Factor** (`computeRecoveryFactor`) | `netProfit / maxDrawdownAbs` | How many times over net profit paid back the worst dollar drop. | `$500 / $204 = 2.45×`. |
| **Exposure** (`computeExposure`) | `count(positionQty ≠ 0) / totalSnapshots` | Fraction of time you actually hold market risk. | If open on 3 of 5 bars → `0.60` (`60%`). |
| **Trade Frequency** (`computeTradeFrequency`) | `perDay = N / spanDays` (×7, ×30.4375, ×365.25) | How often the strategy trades across calendar time. | 5 trades over 4 days → `1.25/day`, `8.75/wk`. |

## 7.5 Drawdown Metrics (`src/core/analytics/drawdown.ts`)

| Metric (`function`) | Formula | Plain English | Worked Example (`10k, 10.2k, 9996, 10196, 10.5k`) |
| :--- | :--- | :--- | :--- |
| **Running Peak** (`computeUnderwaterSeries`) | `peak_i = max(E_0..E_i)` | Highest equity seen so far. | `10000, 10200, 10200, 10200, 10500`. |
| **Max Drawdown** (`computeDrawdownEvents`) | `max(peak_i - E_i)` & `% = ddAbs / peak` | Worst peak-to-trough fall before recovering (ranked top 5). | Peak `10200` → trough `9996` = **`$204 (2.00%)`**. |
| **Time Under Water** (`computeDrawdownAnalysis`) | `count(ddAbs > 0) / totalBars × 100` | % of bars spent below an old high-water mark. | `2 / 5 = 40.0%` (bars at `9996` and `10196`). |
| **Ulcer Index** (`computeUlcerIndex`) | `√( (1/N) · Σ ddPct_i² )` | Measures both *depth* and *duration* of pain (stresses big drops). | `√((0+0+4+0.0015+0)/5) = 0.895`. |

## 7.6 Trade Performance & Quality Metrics (`tradeMetrics.ts`, `tradeQuality.ts`)

| Metric (`function`) | Formula | Plain English | Worked Example (5 trades) |
| :--- | :--- | :--- | :--- |
| **Net Profit** (`computeNetProfit`) | `Σ netPnl_i` | Total dollars won minus lost after fees/swap. | `+$700.00`. |
| **Profit Factor** (`computeProfitFactor`) | `Σ(wins) / |Σ(losses)|` | Dollars won for every `$1` lost (`null` if zero losses). | `$950 / $250 = 3.80`. |
| **Expectancy ($)** (`computeExpectancyUsd`) | `NetProfit / N` = `WR·AvgWin - LR·|AvgLoss|` | Expected dollars per average trade. | `$700 / 5 = +$140.00/trade`. |
| **Expectancy (R)** (`computeExpectancyR`) | `(1/M) · Σ rMultiple_j` | Average gain expressed in initial-risk units (`1R`). | `(+4 - 1.5 + 3 - 1 + 2.5)/5 = +1.40R`. |
| **Win Rate** (`computeWinRate`) | `wins / totalTrades` | Fraction of profitable trades. | `3 / 5 = 0.60` (`60%`). |
| **Payoff Ratio** (`computeWinLossStats`) | `avgWin / |avgLoss|` | Size of average winner vs average loser. | `$316.67 / $125.00 = 2.53`. |
| **Max Streaks** (`computeMaxStreaks`) | Longest run of `>0` or `<0` (`0` resets both) | Worst losing streak / best winning streak to prepare psychologically. | Max W = `1`, Max L = `1`. |
| **SQN** (`computeSqn`) | `√N · mean(R) / sampleStd(R)` (also `capped100`: `√min(N,100)`) | Van Tharp's consistency score combining edge & sample size (`N ≥ 2`). | `√5 × 1.4 / 2.485 = 1.26`. |
| **Tail Ratio** (`computeTailRatio`) | `|Q(0.95)| / |Q(0.05)|` | Compares extreme big winners vs extreme big losers (`N ≥ 2`). | Computed from linear-interpolated P95 & P5 of `netPnl`. |
| **Side Splits** (`computeSideSplit`) | Same stats filtered to `side === 'long'` or `'short'` | Reveals if a strategy only works in one direction. | Long-only vs short-only diagnostic table. |
| **MAE / MFE** (`tradeQuality.ts`) | Worst adverse / best favorable move during trade | Checks if stops are too tight or targets leave money on the table. | Logged in points & USD on every trade (`backtestEngine.ts` lines 1617–1622). |

## 7.7 Statistical Confidence: PSR & DSR (`src/core/analytics/sharpeConfidence.ts`, `normal.ts`)

These two formulas (Bailey & López de Prado, 2012 & 2014) answer the most important quant question: *"Is this Sharpe ratio real, or could I have gotten lucky by trying lots of tweaks?"* Note that **all inputs use per-period (daily) Sharpe, NOT annualized Sharpe**, and **`kurt` is non-excess kurtosis (normal = 3.0)**.

1. **Probabilistic Sharpe Ratio (`computePsr`):**
- **Plain English:** Probability that the *true* Sharpe exceeds benchmark `SR*` (usually `0`), after adjusting for short history (`T`), skewness, and fat tails (`kurt`).
- **Worked Example:** Suppose `SR = 0.10/day`, `SR* = 0`, `T = 101` days, normal returns (`skew = 0`, `kurt = 3`). Denominator = `√(1 + 0.5 × 0.01) = √(1.005) = 1.0025`. `z = (0.10 × 10) / 1.0025 = 0.9975`. `PSR = Φ(0.9975) ≈ 84.1%` (not yet 95% confident!).

```text
PSR(SR*) = Phi( (SR - SR*) * sqrt(T - 1) / sqrt(1 - skew*SR + ((kurt - 1)/4)*SR^2) )
```

2. **Deflated Sharpe Ratio (`computeDsr`):**
- **Plain English:** Raises the benchmark from `0` to `SR₀` — the highest Sharpe you'd expect *purely by luck* after testing `N` distinct variants whose per-period Sharpe variance is `V`. If `N < 2`, `T < 2`, `returnStd === 0`, or *any* variant has a non-finite Sharpe, `computeDsr` refuses to guess and returns `status: 'not_applicable'` (never silently drops bad variants!).
- **Variant Collection (`collectDistinctStrategyVariants`):** Deduplicates exact reruns by `strategyVersionId + canonicalParamsKey`, counts **IS split only** (excludes `VAL`/`OOS`), and matches dataset/date range. Note `DSR_TRIALS_DISCLOSURE`: `N` is raw logged variants, not an estimate of independent trials.

```text
SR0 = sqrt(V) * [ (1 - gamma)*Phi^-1(1 - 1/N) + gamma*Phi^-1(1 - 1/(N*e)) ],  gamma ~ 0.5772156649
DSR = PSR(SR0)
```

## 7.8 Resampling, Robustness, Regimes, Time & Scorecards

| Module (`src/core/analytics/`) | Key Functions & Purpose |
| :--- | :--- |
| `resampling.ts` | Deterministic seeded **Bootstrap** 95% confidence intervals (expectancy, win rate, PF) and **Monte Carlo** trade-order reshuffling (P95/P99 max drawdown; final equity stays invariant under permutation). |
| `robustnessTests.ts` | **Cost Stress Matrix** (fee/slippage/CFD-spread multipliers & break-even ticks), **Concentration Tests** (expectancy excluding best 1/3/5 trades, top 5%, best month), and **Parameter Plateau vs Spike** detection. |
| `regimeAndWalkForward.ts` | `classifyPriorOnlyVolTerciles` (buckets volatility using **strictly prior** bars — zero look-ahead), `computeFullRegimeBreakdown`, and `computeWalkForwardSummary` (Walk-Forward Efficiency = OOS / IS annualized return). |
| `rolling.ts` | `computeRollingTradeMetrics` (windowed expectancy/win rate) and `computeRollingReturnSharpe` (rolling Sharpe over equity returns). |
| `timeBreakdowns.ts` | `computeMonthlyReturns`, `computeBestWorstPeriods`, and `computeTimeBreakdowns` (monthly, quarterly, yearly, weekday, hour-of-day ET). |
| `evidenceScorecard.ts` | Grades a run (`Strong`, `Preliminary`, `Insufficient`) against editable thresholds (`minTradesPass`, `minPsrPct`, `minDsrPct`, `maxMcP95DrawdownPct`, `minExpectancy2xCostsUsd`, holdout status, etc.). |
| `pitchDeckBuilder.ts` | `evaluatePitchExportGate` (blocks/watermarks investor decks if checks fail), `computePnlReconciliation`, `computeInvestorAllocationModel` (high-water-mark fees), `computeMonthlyReturnsMatrix`, and `buildStandalonePitchDeckHtml`. |
| `tearSheetExport.ts` | Generates self-contained one-page HTML tear sheet with inline SVG charts, scorecard, provenance, and disclaimers. |
| `strategySummaryBuilder.ts` | Builds the plain-English Strategy Summary view keeping exact parity with Analytics metrics (including honest 0-trade handling). |

---

# Chapter 8 — Server, APIs, API Keys, and Security

The Express backend (`server.ts`, 743 lines) binds by default to **`HOST=127.0.0.1`** and **`PORT=3000`**. Its sole purpose is proxying external APIs with server-side keys, caching heavy downloads, running local Python bridges, and serving the Vite bundle.

## 8.1 Complete Route Reference (`server.ts`)

| Method & Path | Service File | Purpose & Key Guardrails |
| :--- | :--- | :--- |
| `GET /api/health` | `server.ts` | Simple health probe for dev/container monitoring. |
| `GET /api/mt5/symbols`, `/symbol-info`, `/bars` | `server.ts` → `scripts/mt5_pull.py` | Local Windows MetaTrader 5 bridge. Spawned with `shell: false` and 30 s timeout. |
| `GET /api/dukascopy/instruments`, `/bars` | `server.ts` (`dukascopy-node`) | Makes two pulls (`bid` and `ask`) so CFD backtests get real historical spread series. |
| `GET /api/market-data` | `server.ts` | Proxies Yahoo Finance v8 delayed chart JSON; drops unaligned forming ticks. |
| `GET /api/databento/status`, `/cache` | `server/databentoService.ts` | Reports key configuration & `.databento-cache/manifest.json` (key redacted). |
| `POST /api/databento/estimate` | `server/databentoService.ts` | Asks Databento for cost estimate *before* any spend happens. |
| `POST /api/databento/download` | `server/databentoService.ts` | Basic auth; enforces `DATABENTO_MAX_COST_USD` spending cap AND requires `confirmed === true`. |
| `GET /api/live/status`, `/stream` · `POST /start`, `/stop` | `server/liveFeedService.ts` | SSE live feed (Databento Live Python bridge + MT5 polling). Strictly read-only (`orderPlacementEnabled: false`). |
| `GET /api/alpaca/status`, `/cache` | `server/alpacaService.ts` | Key status & `.alpaca-cache/` inventory. |
| `POST /api/alpaca/download`, `/download-stream` | `server/alpacaService.ts` | Downloads bars & corporate actions with 429 retry backoff and SSE progress. |
| `GET /api/alpaca/fills` | `server/alpacaLiveAndFills.ts` | Read-only broker `FILL` activities only (zero order-placement endpoints exist). |
| `GET /api/alpaca/live/status`, `/stream` · `POST /start`, `/stop` | `server/alpacaLiveAndFills.ts` | Shared single WebSocket per tier (`SIP`/`IEX`/`DELAYED`), strict host allowlist, SSE fan-out. |
| `POST /api/strategies/translate` | `server/strategyTranslateService.ts` | Calls `@google/genai` `ai.interactions.create()` (`model: 'gemini-helium'`, `store: false`, JSON schema output). Returns HTTP `503` if key missing, `502` on upstream failure. |

## 8.2 Environment Variables (`.env.example` — Names Only, No Secrets)

| Variable | Used By | Purpose |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | `strategyTranslateService.ts` | Server-side key for plain-English → `UnifiedStrategySpec` translation. |
| `APP_URL` | `server.ts` / hosting | Public base URL of the app instance. |
| `HOST` | `server.ts` | Bind address (defaults to `127.0.0.1`). |
| `DATABENTO_API_KEY` | `databentoService.ts`, `liveFeedService.ts` | Paid Databento historical/live API key. |
| `DATABENTO_MAX_COST_USD` | `databentoService.ts` | Hard dollar cap preventing accidental expensive downloads. |
| `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` | `alpacaService.ts`, `alpacaLiveAndFills.ts` | Alpaca market data & read-only fills credentials. |
| `APCA_DATA_BASE_URL` / `APCA_TRADING_BASE_URL` | `alpacaService.ts`, `alpacaLiveAndFills.ts` | Optional endpoint overrides (checked against allowlist for live WS). |

## 8.3 Security Posture & Honest Caveats

- **Keys stay server-side:** The browser never receives `GEMINI_API_KEY`, `DATABENTO_API_KEY`, or Alpaca secrets; Databento status routes explicitly redact keys.
- **No trading/order execution:** Neither Databento, MT5, nor Alpaca routes expose order-placement endpoints.
- **Strict AI patch allowlist:** `src/core/strategyTranslator.ts` validates and strips unknown keys or code payloads from Gemini output (`GT-TRN-06`), and never mutates a strategy until the user confirms.
- **No OS-level sandbox on *legacy custom JS* strategies (`WARNING`):**  
  In `src/core/strategies.ts`, `checkStrategySafety` screens user-written JavaScript using a **regex blocklist** (`window`, `document`, `fetch`, `XMLHttpRequest`, storage, `eval`/`Function`, `Math.random`, `Date.now`) before executing via `new Function('ctx', ...)`. A clever obfuscated script can bypass regex checks — it is a safety guardrail against accidents, **not** true sandbox isolation. By contrast, unified `version.spec` strategies execute through `compileUnifiedStrategySpec` with **zero `new Function`**.
- **No built-in user authentication / CSRF layer on `server.ts`:** The server assumes it runs locally on `127.0.0.1` or inside a private preview container. **Do not expose port 3000 directly to the public internet** with paid API keys configured unless you put authentication in front of it.

---

# Chapter 9 — Tests: What Each Group Protects, What Isn't Covered, and How to Add One

Running `npm test` executes `scripts/run-golden-tests.ts` (via `tsx`), which runs **16 offline deterministic test suites totaling 146 tests**. The current verified result is **`total 146 passed 146`**. The same tests also power the in-browser `GOLDEN` badge in the top bar.

## 9.1 Complete Golden Test Suite Map (146 / 146 Passing)

| Suite File (`src/core/*`) | IDs | Count | What It Protects |
| :--- | :--- | :---: | :--- |
| `goldenTests.ts` | `GT-01..12`, `GT-ORB-01..12`, `GT-CFD-01..07`, `GT-DATA-01..07`, `GT-DKS-01..05` | 43 | Core futures fills, stop-first bars, fees/slippage, ORB rules, CFD spread/margin/swap/stop-out, CSV import, and Dukascopy dual bid/ask pulls. |
| `analytics/goldenTests.ts` | `GT-AN-01..10` | 10 | Trade metrics, drawdowns, rolling windows, time breakdowns, and missing-setting guards (no silent CFD annualization). |
| `analytics/phase5GoldenTests.ts` | `GT-AN-11..21` | 11 | Normal CDF/Acklam inverse, PSR, DSR (`N=100`, `N=46` + N/A guardrails), variant deduplication, seeded Bootstrap/MC, cost stress, concentration, prior-only vol terciles, WF efficiency, Holdout Lock. |
| `analytics/phase6GoldenTests.ts` | `GT-AN-22..32` | 11 | Evidence Scorecard levels, Tear Sheet HTML, DSR audit, Pitch Deck allocation/HWM fees, export gate & reconciliation, real-engine CME daily returns → PSR/DSR/Holdout, Strategy Summary parity. |
| `databentoGoldenTests.ts` | `GT-DB-01..06`* | 6 | NDJSON `1e-9` fixed-point parser, symbology roll extraction, roll-safe resampling, two-roll gaps (`+50`, `-30`), spending guard & cache planner. (*Prints `GT-DB-06` before `GT-DB-05` in runner order.*) |
| `dataQualityGoldenTests.ts` | `GT-DQ-01..05` | 5 | Exact NY/Chicago DST transitions, CME trade dates/holidays/early closes, flag-only quality reporting, gap classification, dataset provenance on run summaries. |
| `liveFeedGoldenTests.ts` | `GT-LF-01..05` | 5 | `LiveBarBuilder` UTC bucketing & mid-bucket roll isolation, `ClosedBarSignalGate` blocking forming/stale/duplicate bars, reconnect backoff, gap backfill planner. |
| `reliabilityGoldenTests.ts` | `GT-REL-01..06` | 6 | Missing roll price hard stop, Data Gate blocking vs warnings, open-position + CFD swap reconciliation, no look-ahead invariance, gap-through stop, Thanksgiving 13:00 ET early close. |
| `alpacaGoldenTests.ts` | `GT-EQ-01..05` | 5 | Alpaca bar parsing, RTH/ETH DST filtering, NYSE/Nasdaq holiday/early-close calendar, corporate action backward adjustment, cache key isolation & equity Data Gate. |
| `equityExecutionGoldenTests.ts` | `GT-EQ-06..15` | 10 | 4:1 forward split, 1:5 reverse split + cash-in-lieu, dividends/short CIL, HTB borrow (`36.5%/yr × 10d = $100`), whole/fractional shares & `$5` raw filter, SEC/TAF/CAT fees, gap-through stop, volume halts, Black Friday flatten, Rule 4210 (no $25k PDT). |
| `equityStageCGoldenTests.ts` | `GT-EQ-16..20` | 5 | Equity portfolio risk & survivorship warning, read-only Alpaca `FILL` parser, slippage/qty drift reconciliation, live stream URL allowlist & `SIP`/`IEX`/`DELAYED` labels. |
| `targetedFixesGoldenTests.ts` | `GT-FIX-01..04` | 4 | Equity single-symbol & portfolio sealed holdout, saved equity run parity (PSR/Pitch/HTML), Rule Builder/custom code & ORB on equities, same-timestamp dual-contract roll with moving market. |
| `strategySpecGoldenTests.ts` | `GT-SPEC-01..05` | 5 | `UnifiedStrategySpec` defaults/readback/diff/hash, safety validator, `exitMode` selector (`target_only` vs `eod_flatten_only` vs `target_or_eod`), deterministic partial/trailing/lockout/maxBars hooks, unsupported capability detector. |
| `strategyPresetsGoldenTests.ts` | `GT-PRE-01..10` | 10 | All 8 Stage 2 presets validated on hand-made bars with known trades (zero profit claims, legacy intact) + no look-ahead invariance across all 8. |
| `strategyTranslatorGoldenTests.ts` | `GT-TRN-01..06` | 6 | Multi-rule plain-English translation diffs, vague-word clarification, unsupported request surfacing, "no stop" human confirmation gate, conflicting `exitMode` rejection, strict allow-listed patch applier. |
| `strategyVersioningStage4Tests.ts` | `GT-VER-01..04` | 4 | Immutable version history & prompt preservation, non-destructive Undo, DSR counting both tested versions (deduplicating exact reruns), sealed holdout blocking unified-spec presets. |

## 9.2 What Is *Not* Covered by Tests

> **UNTESTED:** Treat these areas as manual verification items before relying on them in production:
> - **Live external API calls:** Paid Databento downloads/live streams, Alpaca SIP/IEX WebSockets & fills, Windows MT5 terminal bridge (`mt5_pull.py`), Yahoo Finance uptime/schema changes, and live Gemini HTTP calls to `POST /api/strategies/translate`.
> - **React UI & browser click flows:** There are no Playwright/Cypress/Testing Library end-to-end tests checking rendering, modals, responsive layout, or keyboard shortcuts.
> - **IndexedDB quota / browser eviction:** Large dataset storage limits and Safari/Firefox private-browsing IndexedDB quirks are not automated.

## 9.3 How to Add a New Golden Test

1. Pick the matching suite file in `src/core/` (or create `src/core/myFeatureGoldenTests.ts` returning an array of `{ id, name, passed, expectedSummary, actualSummary }`).
2. Construct **small hand-made bars** (5–20 bars) so you can verify every penny by hand — never use random bars without a fixed seed.
3. Assert the exact expected value (do **not** weaken expected values to make a broken test pass).
4. If creating a new file, import and loop over it inside `scripts/run-golden-tests.ts` and add its length to `total`.
5. Run `npm test` and `npm run lint` (`tsc --noEmit`).

---

# Chapter 10 — How to Run, Build, Back Up, and Undo Changes with Git

## 10.1 Day-to-Day Commands (`package.json`)

| Command | What It Runs | Notes |
| :--- | :--- | :--- |
| `npm install` | Installs packages from `package.json` | Run once after cloning/downloading the repo. |
| `npm run dev` | `tsx server.ts` | Starts Express + Vite dev middleware on `http://127.0.0.1:3000`. |
| `npm run build` | `vite build` | Compiles production browser bundle into `dist/`. |
| `npm start` | `tsx server.ts --prod` | Serves `dist/` + `/api/*` in production mode. |
| `npm test` | `tsx scripts/run-golden-tests.ts` | Runs all 146 offline golden tests (exits non-zero on failure). |
| `npm run lint` | `tsc --noEmit` | Type-checks the entire codebase without emitting files. |

> **NOTE:** Copy `.env.example` to `.env` if you want Databento, Alpaca, or Gemini translation. **Never** commit `.env` or paste real keys into frontend code.

## 10.2 Backups: Two Different Halves

1. **Browser Workspace Backup (`src/core/storage.ts`):**  
   In **Settings (`SET`)**, export the **`IRIDIUM663_WORKSPACE_BACKUP` v3** JSON bundle created by `createWorkspaceBackup`. It bundles `localStorage` metadata and IndexedDB artifacts with a `fastHashHex` integrity checksum. Use `restoreWorkspaceBackup` in Settings to reload it on another browser or after clearing cookies.
2. **Server Disk Caches:**  
   Copy `.databento-cache/`, `.alpaca-cache/`, and `.dukascopy-cache/` manually if you want to avoid re-downloading big historical archives after moving computers. (Keep `.env` backed up separately in a password manager.)

## 10.3 Using Git to Back Up & Undo Changes (Student Starter Guide)

> **WARNING:** This workspace currently has **no Git repository** (`.git/` does not exist). Initializing Git before making your own edits gives you an instant "Ctrl+Z time machine" for code.

### One-Time Setup

```bash
git init
```

Create (or verify) a `.gitignore` file so secrets, giant caches, and generated files are **never** committed:

```text
node_modules/
dist/
.env
.databento-cache/
.alpaca-cache/
.dukascopy-cache/
*.log
```

Then save your clean baseline checkpoint:

```bash
git add .
git status                 # Double-check .env and caches are NOT listed!
git commit -m "Baseline: IRIDIUM663 146/146 tests passing"
```

### Safe Workflow When Changing Code

- **Before experimenting:** `git checkout -b try-my-metric` (puts edits on a safe side branch).
- **See exactly what changed:** `git diff`
- **Undo unsaved edits to one file:** `git restore src/core/analytics/returnRatios.ts`
- **Save a checkpoint after tests pass:** `npm test && npm run lint && git add . && git commit -m "Add Ulcer Performance Index"`
- **Undo a bad past commit safely (keeps history):** `git revert <commit-hash>`
- **Inspect past checkpoints:** `git log --oneline`

---

# Chapter 11 — Recipes: Step-by-Step Extensions

Each recipe lists the exact files and functions to touch, in order, keeping changes small and testable.

## 11.1 Recipe: Add a Strategy Preset

1. Open `src/core/strategyPresets.ts` and copy an existing unified preset entry (for example `VWAP Pullback` or `Bollinger Squeeze Breakout`).
2. Fill its neutral `description` (idea, exact rules, default parameters, **when it is expected to fail** — never claim profitability) and set its `UnifiedStrategySpec` fields (all 5 groups).
3. Verify its compiled logic runs deterministically through `src/core/strategySpecCompiler.ts` (`compileUnifiedStrategySpec`) — add a trigger case there only if the preset needs a brand-new condition.
4. Register a hand-made-bar test in `src/core/strategyPresetsGoldenTests.ts` checking exact entry/exit prices plus a future-bar mutation look-ahead check.
5. Run `npm test && npm run lint`.

## 11.2 Recipe: Add a New Metric

1. Put the pure math function in the matching module under `src/core/analytics/` (`returnRatios.ts`, `drawdown.ts`, `tradeMetrics.ts`, etc.) with explicit `null` guards for small samples or zero denominators (never emit `NaN` or `Infinity`).
2. Export it from `src/core/analytics/index.ts` and add its field to the result interface in `src/core/analytics/types.ts`.
3. Wire it into the aggregator (`computeTradeReturnMetrics` in `tradeMetrics.ts` or `computeDrawdownAnalysis` in `drawdown.ts`).
4. Surface it in `src/views/analytics/AnalyticsHeader.tsx`, `InstitutionalDashboardTab.tsx`, or `StrategySummaryView.tsx` (and `strategySummaryBuilder.ts` to keep parity).
5. Add a hand-computed test case to `src/core/analytics/goldenTests.ts` and run `npm test`.

## 11.3 Recipe: Add a New Data Source

1. Create a server-only service file in `server/` (for example `server/polygonService.ts`) that reads its key from `process.env`, caches raw responses under `.polygon-cache/`, normalizes timestamps to UTC ISO strings, and redacts secrets in error logs.
2. Mount routes in `server.ts` (`/api/polygon/status`, `/api/polygon/cache`, `POST /api/polygon/download`). Never return raw API keys to the browser.
3. Add a client wrapper in `src/core/` (following `databentoEngine.ts` or `alpacaEngine.ts`) returning standard `Bar[]` with `provider` and `fingerprint`.
4. Add a button/panel in `src/views/data/DataSourcePullBar.tsx` and update the provider label switch in `src/App.tsx` (lines 1847–1864).
5. Add an offline parser golden test (mock JSON → expected `Bar[]` + error handling).

## 11.4 Recipe: Add a New Instrument

1. Add the contract or ticker spec (symbol, `assetClass`, `tickSize`, `multiplier`, `commission`, `exchangeFee`, currency, session/timezone, and CFD fields `contractSize`/`leverage`/`swapLong`/`swapShort`/`rolloverTimeServer` if CFD).
2. Check where specs are seeded/edited: `src/views/data/DataInstrumentsTab.tsx` (futures/general), `src/views/cfd/useCfdSpecEditor.ts` (CFD broker specs), or `EquityDeskView.tsx` (`specs` tab for equities/borrow).
3. If it trades on unusual holiday hours, update `src/core/usEquityCalendar.ts` (equities) or the CME session calendar checks referenced by `GT-DQ-02`.
4. Run a short backtest and inspect `dataGate` warnings for `off-tick` or `session mismatch` flags.

## 11.5 Recipe: Add a New Screen

1. Create `src/views/MyNewView.tsx` accepting optional `envMode?: 'futures' | 'cfd' | 'equity'`.
2. Add the screen ID to `NavScreen` (`src/types/quant.ts`) and/or `CfdScreen` / `EquityScreen` (`src/App.tsx`).
3. Append an entry to `NAV_ITEMS`, `CFD_NAV_ITEMS`, or `EQUITY_NAV_ITEMS` in `src/App.tsx` (lines 71–136) and add a short alias in `COMMAND_ALIAS` (lines 138–191) so `<GO>` jump works.
4. Render `<MyNewView />` inside the `<main>` switcher in `src/App.tsx` (lines 1408–1523).
5. Run `npm run lint && npm run build` to verify types and bundle compilation.

---

# Chapter 12 — Troubleshooting, Known Limitations, and Glossary

## 12.1 Quick Troubleshooting Table

| Symptom / Error | Likely Cause | Fix |
| :--- | :--- | :--- |
| `EADDRINUSE` on port `3000` | Another process is already using port 3000. | Stop the old process or check what is bound to `3000` before restarting `npm run dev`. |
| `503` from `/api/strategies/translate` | `GEMINI_API_KEY` is missing in server `.env`. | Add `GEMINI_API_KEY` to `.env` (never client code) and restart the server. |
| Databento download blocked | Cost exceeds `DATABENTO_MAX_COST_USD` or `confirmed !== true`. | Run estimate first, review dollar cost, raise cap only deliberately in `.env`, then confirm. |
| MT5 endpoints fail / timeout | Python or Windows MetaTrader 5 terminal not running (`scripts/mt5_pull.py`, 30 s timeout). | Use Dukascopy or CSV import on Linux/macOS; run MT5 bridge only on Windows with MT5 open. |
| Backtest blocked by **Data Gate** | Duplicate timestamps, `high < low`, NaN/≤0 prices, or off-tick price. | Inspect flagged bars in `DATA` → Inspector; clean opt-in via Data Hygiene or re-download. |
| Futures roll stops the run | Missing `oldPrice` or `newPrice` at the exact same roll timestamp. | Re-download overlapping contracts or verify the roll schedule file (`validateAndBuildRollSchedule`). |
| `DSR: not_applicable` | Fewer than 2 distinct IS variants (`N < 2`), `T < 2`, zero variance, or a `NaN` variant Sharpe. | Run at least 2 distinct parameter variants on the *same* dataset/date range and IS split. |
| `node server.ts` fails with `ERR_MODULE_NOT_FOUND`. | Plain Node cannot resolve the extensionless TypeScript imports. | Use `npm start`. |
| Browser storage quota error | Too many large bar datasets or artifacts in browser storage. | Export a workspace backup JSON in `SET`, delete unused datasets in `DATA`, or clear old runs via Desk Snapshots. |

## 12.2 Honest Known Limitations Register

- **Equity survivorship bias:** Historical Alpaca pulls only contain tickers you request today — delisted/bankrupt/merged stocks are typically absent, making backtests look better than history.
- **Bar-only NBBO spread proxy:** Intraday equity spreads are estimated from bar assumptions rather than tick-level Level 1 bid/ask quotes.
- **Current-day shortable snapshot:** `isShortable` checks Alpaca's *current* snapshot, not historical point-in-time borrow availability.
- **Dividend accrual timing:** Dividends credit/debit on **ex-date**, whereas real brokers pay cash on **pay-date** (typically weeks later).
- **Holdout summary field asymmetry:** Equities store `holdoutEnforced` & `holdoutExcludedCount` directly on `BacktestRunSummary`; futures/CFD record them in `metrics.healthReport`, `metrics.warnings`, and `decisionLog`.
- **Annualization `250` vs `252`:** `stats.ts` defaults to `252`, while `backtestEngine.ts` line 2151 passes `250` for futures daily return stats.
- **Legacy custom JS sandbox:** `checkStrategySafety` + `new Function('ctx', ...)` in `src/core/strategies.ts` is regex screening, not OS/VM isolation. Prefer `UnifiedStrategySpec` (`compileUnifiedStrategySpec`) whenever possible.
- **No server auth / CSRF:** `server.ts` is designed for local `127.0.0.1` or private preview containers, not public multi-user hosting.
- **No `.git` history yet:** Code history in Chapter 4 is reconstructed from test IDs, comments, and blueprints.

## 12.3 Plain-English Glossary

| Term | Plain-English Definition |
| :--- | :--- |
| **Back-Adjusted Bars** | Historical prices shifted up/down at contract rolls or splits so indicators (like moving averages) don't see fake jumps. Trade fills still use **raw** unadjusted prices. |
| **Breakeven Stop** | Moving the protective stop-loss to your entry price (plus optional `breakevenOffsetTicks`) after price moves far enough in your favor. |
| **CME Trade Date** | Futures session accounting day rolling at **17:00 America/New_York** (so Sunday evening belongs to Monday's trade date). |
| **Corporate Action** | A stock event that changes share count or cash balance: forward/reverse split or cash dividend. |
| **Deterministic Engine** | A simulator where the exact same data, rules, and parameters always produce the exact same trades and equity curve down to the penny. |
| **DSR (Deflated Sharpe Ratio)** | A Sharpe confidence score penalized for how many strategy variants you tried — guards against cherry-picking luck. |
| **Holdout Lock** | Sealing off the newest chunk of data (e.g., final 20%) so you cannot peek at or tune on it during research. |
| **HTB (Hard-to-Borrow)** | Annual percentage fee charged by brokers when shorting scarce stocks. |
| **In-Sample (IS) / OOS** | **IS** is the data you design/tune on. **OOS** (Out-of-Sample) is unseen data used to test if the strategy generalizes. |
| **Look-Ahead Bias** | Accidentally using future information (like tomorrow's close) to make today's trading decision — creates fake profits. |
| **MAE / MFE** | **Maximum Adverse / Favorable Excursion**: the worst drawdown and best open profit experienced *while inside* a single trade. |
| **OHLCV** | Open, High, Low, Close prices and trading Volume summarized over one time bar (e.g., 1 minute, 5 minutes, 1 day). |
| **PSR (Probabilistic Sharpe Ratio)** | Probability that a strategy's true Sharpe ratio beats a benchmark after adjusting for sample length, skew, and fat tails. |
| **R-Multiple** | Trade profit or loss divided by initial planned risk (`1R`). Winning `$300` while risking `$100` is `+3R`. |
| **Rule 4210** | FINRA margin rule modeled in the equity engine (2× overnight, 4× intraday buying power; this lab deliberately does not apply the $25k PDT rule). |
| **Slippage** | Difference between the price you expected to fill at and the worse price you actually got due to fast movement or spread. |
| **SSE (Server-Sent Events)** | One-way HTTP stream the server uses to push live bar updates and download progress to the browser. |
| **Swap / Rollover** | Overnight interest credited or charged on open CFD positions (triple on Wednesday to cover the weekend). |
| **Tick Size / Multiplier** | Smallest legal price increment of a futures contract (`0.25` for ES) and the dollar value of a `1.00` point move (`$50` for ES). |
| **Walk-Forward Efficiency** | Ratio comparing out-of-sample annualized return to in-sample annualized return across rolling windows — tests robustness over time. |
