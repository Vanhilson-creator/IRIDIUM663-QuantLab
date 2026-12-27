# IRIDIUM663 QUANT LAB

An institutional-grade, local-first quantitative research, strategy development, event-driven backtesting, optimization, and reporting workstation built directly against the **IRIDIUM663 QUANT LAB Master Project Blueprint v1.1**. It guides a researcher across the complete lifecycle—from raw market-data validation and statistical exploration to live strategy authoring, deterministic execution simulation, walk-forward robustness testing, portfolio reconciliation, and reproducible research reports—with zero hidden assumptions and strict look-ahead protection.

## User Review & Critical Decisions

> [!IMPORTANT]
> **Blueprint Alignment & Confirmed Phase 1 Choices**
> All four clarifying decisions from Phase 1 are locked in below. The primary architectural adaptation from the blueprint is translating the proposed local Python/FastAPI + DuckDB/SQLite stack into an **in-browser React + TypeScript + Web Worker + IndexedDB** modular workstation so every engine runs deterministically inside this hosted web environment with zero external setup, while still preserving the blueprint's strict Python Strategy API through one-click **`.py` spec export**.

- **Confirmed — Broad Institutional Scope**: Build the complete **10-screen workstation** (Overview, Market Data, Research Lab, Strategies, Backtests, Analytics, Optimization, Portfolio, Reports, Settings), plus the **Golden Test Scenarios verification suite** (Blueprint §12.1) and **Strategy Promotion & Lifecycle Gates** (Blueprint §19).
- **Confirmed — Execution Timing & Fill Policy (Appendix B)**: Default to **close-of-bar signal evaluation with next-bar open fills**, paired with **intrabar protective stop/target checks using conservative adverse ordering** (stop-first on same-bar ambiguity). Execution timing (`next_bar_open` vs. `close_of_bar_fill`) and ambiguity policy (`stop_first`, `mark_ambiguous`, `target_first`) remain explicitly selectable per run and permanently recorded in the run manifest.
- **Confirmed — Strategy Authoring**: Provide a **live TypeScript strategy editor** backed by a sandboxed Web Worker runner with typed parameter schemas, look-ahead isolation (exposing only bars up to `t`), SHA-256 versioning, signal preview, and **one-click Python strategy export** matching the Blueprint §4.3 / §19.3 API contract.
- **Confirmed — Persistence**: Use **local workspace persistence** combining **IndexedDB** (high-volume columnar market bars and run artifacts) with structured metadata storage, plus full **JSON workspace backup/restore**, **CSV trade ledger export**, and **standalone HTML research reports** (printable to PDF).
- **Decision Gate — Preloaded Benchmark Datasets**: Because no live vendor feed is configured, the workstation ships with deterministically seeded, clearly labeled **Synthetic Benchmark Futures Datasets** (`MES`, `MNQ`, `ES`, `NQ` across 5m/15m/1h/1d timeframes, including realistic Globex/RTH sessions, DST transitions, overnight gaps, and one intentionally flagged QA sample) alongside a full **CSV/TSV/JSON Import Wizard** for real user-supplied files.
- **Decision Gate — Live Execution Boundary (Blueprint §11.4 & §19)**: Live brokerage trading is strictly excluded from execution. The Strategy Promotion view models the full lifecycle (`Draft → Research Candidate → Backtest Validated → Robustness Reviewed → Paper-Trading Approved → Suspended/Retired`) as an auditable evidence-gate checklist without connecting to live capital.

---

## 1. Overview & Core Concept

- **What It Does**: Provides a disciplined, end-to-end environment to ingest and fingerprint historical futures data, run exploratory statistical studies, author and version strategies without look-ahead bias, execute deterministic event-driven backtests with exact tick-aware accounting, audit performance and robustness (grid/random search, walk-forward, Monte Carlo), aggregate multi-strategy portfolios, and generate reproducible research reports.
- **Target Audience**: Quantitative researchers and systematic futures traders developing and stress-testing strategies on `MES`, `MNQ`, `ES`, and `NQ` (with an extensible multi-asset instrument master ready for equities, ETFs, and FX).
- **Key Value**: Makes it genuinely difficult to mistake an overfitted or optimistically simulated backtest for a robust edge. Every number is traceable to a dataset fingerprint, strategy code hash, contract specification, cost model, execution assumption, random seed, and engine version.

---

## 2. User Experience & Visual Design

### Visual Identity & Theme (Blueprint §10.2 + SaaS Dashboard Standard)

- **Aesthetic Direction**: Restrained, institutional **dark financial workstation** engineered for prolonged research sessions and dense tabular legibility. Flat single-elevation surfaces, crisp 1px structural borders, zero decorative gradients, zero animations beyond subtle `≤150ms` state settling, and zero synthetic telemetry clutter.
- **Color Palette & Tokens** (60–30–10 discipline):
  - *60% Dominant Neutral Canvas*: Deep charcoal obsidian (`--bg-canvas: #0D0F12`).
  - *30% Structural Surfaces & Borders*: Elevated charcoal panels (`--bg-surface: #14171C`), subtle hover/input wells (`--bg-subtle: #1A1E25`), crisp hairline dividers (`--border-subtle: #242933`), muted slate typography (`--text-primary: #E8ECF1`, `--text-secondary: #98A2B3`, `--text-muted: #667085`).
  - *10% Primary Accent*: Restrained institutional amber-orange (`--accent-primary: #E87D24`, hover `#F28E3B`, subtle active tint `rgba(232,125,36,0.12)`) used strictly for active navigation, primary CTAs, focus rings, and chart highlights.
  - *Semantic Market Colors (paired with text/sign, never color alone)*: Positive P&L / Profitable (`#22C55E`), Negative P&L / Drawdown / Alert (`#EF4444`), Caution / Warning / Ambiguous Bar (`#F59E0B`).
- **Typography & Tabular Discipline**:
  - *UI & Display*: `Plus Jakarta Sans` (Regular 400, SemiBold 600) with subtle optical tracking (`+0.01em`) on dark surfaces and clean title-case headers (no uppercase shouting, no code-comment `//` prefixes).
  - *Quantitative Data, Code & Timestamps*: `IBM Plex Mono` strictly enforced with `font-variant-numeric: tabular-nums` on every price, P&L, ratio, percentage, order ID, hash, and table column so decimals align vertically without jitter.
- **Zero-Pill & Spatial Discipline**:
  - Static metadata (timestamps, timeframes, dataset versions, counts, statuses) is rendered as quiet unboxed inline text with `·` or `/` separators—never candy pill badges. Interactive filter bars and segmented controls use crisp bordered buttons.
  - No thick left colored borders (`border-l-4`) or nested cards-within-cards. Content groups separate cleanly with generous padding (`20px–24px`), whitespace, and single hairline dividers.

### Navigation Shell & Layout Architecture

- **Persistent Left Sidebar (`240px`)**: Compact wordmark (`IRIDIUM663`) above the 10 blueprint screens grouped logically:
  - *Workspace*: Overview
  - *Data & Discovery*: Market Data · Research Lab
  - *Development & Simulation*: Strategies · Backtests · Analytics
  - *Validation & Risk*: Optimization · Portfolio
  - *Governance*: Reports · Settings
- **Slim Top Header Bar**: Contextual single-line breadcrumb (e.g., `IRIDIUM663 / Analytics / Run #RB-014`), active instrument/dataset context summary, and at most **1–2 primary action buttons** (e.g., `New Backtest`, `Import Data`).
- **Critical Interface Behaviors (Blueprint §10.3)**:
  - Every chart visibly displays **instrument, timeframe, timezone, data source label (Synthetic vs. User CSV), and date range**.
  - Every performance metric exposes a **formula & convention tooltip** (documenting annualisation, breakeven handling, and undefined/zero-denominator behavior).
  - Full **loading / running / cancelled / empty / error / partial-result** states designed across every view.
  - Sample-size warnings (`n < 30` trades), ambiguous same-bar fill counts, and IS vs. OOS split indicators always appear beside headline metrics.
  - High-density data grids (`36px–40px` rows) with live search, column sorting, filtering, pagination, and one-click CSV export.

### Key User Flows (All 10 Screens)

1. **Overview**: Clean executive research brief showing workspace KPIs (datasets, strategy versions, completed runs, active hypotheses), recent backtest runs table, dataset quality summary, Golden Test Suite pass status, strategy lifecycle funnel, and one-click workflow shortcuts.
2. **Market Data**:
   - *Instrument Master*: Editable contract metadata table for `MES`, `MNQ`, `ES`, `NQ` (root, exchange, multiplier, tick size, tick value, currency, session schedule, roll methodology).
   - *Dataset Catalogue*: Versioned immutable list showing row counts, UTC date coverage, timeframe, quality score/flags, SHA-256 fingerprint, source badge (`Synthetic` or `Imported`), and dependency-checked delete.
   - *Import Wizard*: Drag-and-drop CSV/TSV/JSON uploader → interactive column mapping (`timestamp`, `open`, `high`, `low`, `close`, `volume`, optional `bid`/`ask`) → timezone & DST selector → automated validation preview (duplicates, non-monotonic timestamps, missing session bars, invalid OHLC relationships, zero/negative prices, outlier volume, unexpected gaps) → commit as immutable new version.
   - *Data Inspector*: Filterable canonical bar table plus anomaly log flagging exact timestamps and reasons (no silent data repair).
3. **Research Lab**:
   - Interactive candlestick + volume chart (`lightweight-charts`) with session shading, crosshair OHLC readout, and timeframe/range switcher.
   - Tabs for **Distributions & Stats** (returns histogram, descriptive moments, realised volatility), **Intraday Seasonality** (volatility & range by hour/weekday/session), **Conditional & Event Studies** (forward returns & MFE/MAE excursion windows after user-defined triggers), **Correlation Matrix** (cross-instrument & rolling correlation), and **Regression & Hypotheses** (OLS slope, R², confidence interval, assumptions, and persistent Hypothesis Log linked to Blueprint §5.1).
4. **Strategies**:
   - Catalogue of versioned strategies with prebuilt working futures templates (e.g., *Opening Range Breakout*, *EMA Trend Pullback*, *VWAP Mean Reversion*, *Volatility Breakout*).
   - **Live TypeScript Editor** with typed parameter schema builder (defaults, min/max, step, units, description), look-ahead contract enforcement (`ctx.bars` slices strictly through current bar `t`), **Validate & Unit Test** runner (checks warm-up, determinism, zero future reads), immutable **Save Version** (computing SHA-256 code hash), **Signal Preview** overlaid directly on candlestick chart with traceable decision log, **Export Python Spec (`.py`)**, and **Promotion Gates Panel** (`Draft → Research Candidate → Backtest Validated → Robustness Reviewed → Paper-Trading Approved` with explicit evidence verification checklists).
5. **Backtests**:
   - Explicit run configuration console showing strategy version, dataset version, contract spec snapshot, date window, **execution timing**, **same-bar ambiguity rule**, commission/side, exchange fee/side, slippage (ticks), initial capital, sizing, max daily loss, max trades/day, session filter, and deterministic random seed.
   - Non-blocking **Web Worker execution queue** with progress bar, live bar counter, structured event log, and safe **Cancel Run** button (preserving partial state explicitly marked `cancelled`).
   - Built-in **Golden Test Scenarios** drawer/tab running all **10 Blueprint §12.1 scenarios** (long, short, partial fill/exit, gap-through stop, same-bar stop & target, overnight/DST transition, contract roll/spec change, daily loss limit, duplicate/missing bar detection, cancelled run) against independently hand-calculated expected trade ledgers with exact tick/cent reconciliation.
6. **Analytics**:
   - Headline KPI ribbon with formula tooltips and sample-size / synthetic-data / ambiguity disclaimers.
   - Interactive **Equity & Drawdown Curve** (with aligned benchmark toggle and drawdown shading), **Monthly/Weekly Returns Breakdown**, **Trade Distribution / Streaks / Holding Time**, **MFE vs. MAE Scatter**, and **Regime/Direction/Weekday/Session Breakdowns**.
   - Full **Reconciliation Strip** verifying `Cash + Realised P&L + Unrealised P&L = Equity` and `Fees Applied Once Per Side`.
   - Sortable, filterable, paginated **Trades**, **Fills**, and **Order Events** ledger tabs with CSV export.
   - **Compare Runs** mode placing 2+ selected runs side-by-side (overlaid equity curves, metric delta table, config diff viewer).
7. **Optimization**:
   - Parameter space selector mapped directly from the strategy's typed schema.
   - **Grid Search** & **Seeded Random Search** modes with chronological **Train / Validation / Test** split slider (strictly ordered; zero random shuffling).
   - **Walk-Forward Analysis** configuring rolling or anchored IS/OOS windows and rendering stitched out-of-sample equity alongside efficiency ratio.
   - Interactive **2D Parameter Stability Heatmap**, multi-objective ranking table (return, Sharpe, drawdown, stability, trade count), and **Monte Carlo Trade-Sequence Resampling** (percentile equity fan chart, max drawdown distribution, ruin probability, explicit assumptions).
   - **Multiple-Testing & Selection-Bias Warning Banner** automatically recording and displaying total attempted variants.
8. **Portfolio**:
   - Select multiple completed runs, assign capital allocations or contract weights, and toggle alignment handling for overlapping timestamps.
   - Displays combined **Portfolio Equity & Drawdown**, **Strategy Correlation Matrix & Rolling Correlation**, **Concurrent Position & Gross/Net Exposure**, **Instrument Concentration**, and **Stress Scenarios** (slippage multiplier, adverse shock, peak drawdown stress).
9. **Reports**:
   - Structured Research Report generator combining all Blueprint §4.8 sections: *Hypothesis, Dataset & Quality, Methodology, Explicit Assumptions, Results & Reconciliation, Robustness, Limitations & Statistical Caution, Conclusion*.
   - Saved report archive linked to immutable run IDs & reproducibility manifests.
   - Exports: **Standalone Printable HTML Report** (PDF-ready via print), **CSV Trade Ledger**, and **JSON Reproducibility Manifest**.
10. **Settings**:
    - Storage usage breakdown (IndexedDB datasets vs. workspace metadata), default fee/slippage presets, session calendar & exchange timezone defaults, rounding policy (tick-aware scaled integers).
    - **Backup & Restore Workspace (JSON)** with schema/checksum validation and **dependency-checked deletion** warning before removing any dataset referenced by saved runs or reports.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: In-Browser Event-Driven Engine + Web Workers (vs. Python/FastAPI Backend)**
  - *Chosen Approach*: Pure TypeScript modular domain packages executing heavy backtests, optimizations, and Monte Carlo simulations inside dedicated Web Workers, paired with IndexedDB storage.
  - *Why*: Matches the runtime environment natively with zero backend fragility, keeps the UI responsive during CPU-heavy optimization sweeps, supports safe instant cancellation, and still preserves deterministic offline reproducibility.
  - *Alternatives Considered*: Server-side Express execution was considered, but client-side Web Workers keep massive OHLCV datasets local to the user's browser with zero upload latency, while an optional Python `.py` spec exporter bridges seamlessly to the blueprint's future local FastAPI/Python runtime.

- **Decision 2: Tick-Aware Scaled-Integer Monetary Arithmetic**
  - *Chosen Approach*: Perform futures price rounding, tick distance, gross P&L, commission, fee, and equity math using scaled integer ticks/cents (avoiding binary floating-point drift like `0.1 + 0.2 !== 0.3`).
  - *Why*: Directly satisfies Blueprint §3.4 & §7.4 ("explicit decimal/tick-aware monetary calculations"). All Golden Test scenarios reconcile to the exact cent.

- **Decision 3: `lightweight-charts` + `recharts` + Custom Canvas/SVG Matrices**
  - *Chosen Approach*: Use TradingView's `lightweight-charts` for dense OHLC candlestick + volume + signal overlay charts (high performance across thousands of bars), `recharts` for equity/drawdown curves, histograms, scatter plots, and Monte Carlo fan charts, and custom crisp SVG/DOM grids for correlation & parameter stability heatmaps.
  - *Why*: Directly resolves Appendix B's charting question with the strongest tool for each visualization class without bloated dependencies.

- **Decision 4: Conservative Default Execution Model**
  - *Chosen Approach*: Signal evaluated at close of bar `t`, submitted order filled at open of bar `t+1` (with slippage), plus intrabar stop/target monitoring where same-bar dual touches resolve **adverse (stop-first)** by default and increment an explicit `ambiguousBarsCount` warning metric.
  - *Why*: Enforces Blueprint §2.1 ("No look-ahead") and §7.3 ("Never silently assume the favourable sequence").

- **Decision 5: Sandboxed Strategy Execution**
  - *Chosen Approach*: User-edited TypeScript/JavaScript strategy functions are transpiled/validated via safe lightweight syntax checks and executed inside the Web Worker with frozen read-only historical bar slices (`t` max index), deterministic seeded PRNG, and per-run execution guards—never allowing access to `window`, `document`, or future array indices.
  - *Why*: Enables real live strategy authoring requested in Phase 1 while upholding strict look-ahead prevention and runtime safety.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System Architecture Diagram

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        IRIDIUM663 QUANT LAB (React UI)                     │
│  ┌──────────────────────────────────────────────────────────────────────┐  │
│  │  Sidebar (10 Screens) · Top Breadcrumb Bar · Context/Quick Actions   │  │
│  └──────────────────────────────────────────────────────────────────────┘  │
│  Overview │ Market Data │ Research Lab │ Strategies │ Backtests            │
│  Analytics│ Optimization│ Portfolio    │ Reports    │ Settings             │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ Typed State Actions & Queries
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                     Application Store & Domain Layer                       │
│  ┌────────────────┐  ┌──────────────────┐  ┌────────────────────────────┐  │
│  │ Data & Quality │  │ Strategy Engine  │  │ Analytics & Portfolio      │  │
│  │ Validator      │  │ + Py Exporter    │  │ + Report Builder           │  │
│  └───────┬────────┘  └────────┬─────────┘  └──────────────┬─────────────┘  │
└──────────┼────────────────────┼───────────────────────────┼────────────────┘
           │                    │ Job Messages / Cancel     │
           │                    ▼                           │
           │  ┌──────────────────────────────────────────┐  │
           │  │   Web Worker Pool (Non-Blocking CPU)     │  │
           │  │  • Event-Driven Backtest Simulator       │  │
           │  │  • Grid / Random / Walk-Forward Opt      │  │
           │  │  • Monte Carlo Resampler (Seeded PRNG)   │  │
           │  │  • Golden Test Scenario Verifier (10/10) │  │
           │  └────────────────────┬─────────────────────┘  │
           │                       │                        │
           ▼                       ▼                        ▼
┌────────────────────────────────────────────────────────────────────────────┐
│               Local-First Persistence Layer (Zero Backend)                 │
│  ┌──────────────────────────────────┐  ┌────────────────────────────────┐  │
│  │ IndexedDB (Market Data & Runs)   │  │ Local JSON Workspace Metadata  │  │
│  │ • Immutable OHLCV Bar Chunks     │  │ • Instruments & Contracts      │  │
│  │ • Order Events, Fills, Trades    │  │ • Dataset Manifests & Hashes   │  │
│  │ • Equity Curve Snapshots         │  │ • Strategy Versions & Gates    │  │
│  │ • Optimization Variant Ledgers   │  │ • Hypotheses, Reports, Config  │  │
│  └──────────────────────────────────┘  └────────────────────────────────┘  │
│                 Export / Restore: JSON Backup · CSV · HTML                 │
└────────────────────────────────────────────────────────────────────────────┘
```

### Canonical Event-Driven Simulation Pipeline

```
Historical Bar Stream (UTC, Bar t)
        │
        ▼  [Frozen Read-Only Slice: bars[0..t] — Zero Look-Ahead]
Strategy Interface (onInit / onBar / onExit) ──▶ Signal / Order Intent
        │
        ▼
Risk & Order Manager (Session Filters · Max Daily Loss · Max Trades · Sizing)
        │
        ▼
Execution Simulator (Next-Bar Open · Stop/Limit/Market · Slippage · Fees)
        │  [Ambiguous Same-Bar Touch → Conservative Stop-First Default]
        ▼
Portfolio & Accounting Ledger (Scaled-Integer Tick Math · Reconciliation)
        │
        ├──▶ Order Events · Fill Records · Closed Trades (MAE/MFE/R-Multiple)
        ├──▶ Equity & Drawdown Snapshots
        └──▶ Reproducibility Manifest (Data Hash · Code Hash · Seed · Config)
```

### Core Logical Data Entities (Blueprint §9 Parity)

| Entity | Storage Layer | Key Fields & Purpose |
| :--- | :--- | :--- |
| `Instrument` | Metadata Store | `id`, `symbol`, `root`, `exchange`, `assetClass`, `currency`, `multiplier`, `tickSize`, `tickValue`, `sessionCalendar`, `rollPolicy` |
| `Contract` | Metadata Store | `id`, `instrumentId`, `expiry`, `firstNotice`, `lastTrade`, `status` |
| `Dataset` | Metadata Store | `id`, `name`, `sourceType` (`synthetic`/`imported`), `timeframe`, `dateStartUtc`, `dateEndUtc`, `timezone`, `rowCount`, `fingerprint` (SHA-256), `qualityReport`, `transformLog`, `status` |
| `BarChunk` | IndexedDB | `datasetId`, `instrumentId`, `timestampUtc`, `open`, `high`, `low`, `close`, `volume`, `sessionId`, `qualityFlags` |
| `Strategy` & `StrategyVersion` | Metadata Store | `id`, `name`, `description`, `promotionStage`, `gateEvidence`, `version`, `code`, `codeHash` (SHA-256), `parametersSchema`, `interfaceVersion`, `createdAt` |
| `BacktestRun` | Metadata + IndexedDB | `id`, `strategyVersionId`, `datasetId`, `config` (immutable snapshot), `engineVersion`, `seed`, `status`, `startedAt`, `completedAt`, `ambiguousBarCount`, `reconciled`, `metrics` |
| `OrderEvent`, `Fill`, `Trade` | IndexedDB | Full lifecycle records (`created → submitted → accepted/rejected → working → partially_filled/filled/cancelled/expired`), fees/slippage per side, `mae`, `mfe`, `rMultiple` |
| `EquitySnapshot` | IndexedDB | `runId`, `timestampUtc`, `cash`, `realisedPnl`, `unrealisedPnl`, `equity`, `drawdownAbs`, `drawdownPct` |
| `Experiment` & `ExperimentRun` | Metadata + IndexedDB | `id`, `name`, `hypothesis`, `splitConfig`, `objective`, `totalVariantsAttempted`, `parameterSet`, `splitLabel` (`IS`/`VAL`/`OOS`), `monteCarloResult` |
| `Hypothesis` & `Report` | Metadata Store | Structured research observations, linked run/experiment IDs, reproducibility manifest, conclusions, limitations, export timestamp |

### Interactive Component & State Mapping

- **Global Workspace Context**: Hydrates instruments, dataset manifests, strategies, hypotheses, run summaries, and reports on boot (auto-seeding the deterministic benchmark datasets on first load if IndexedDB is empty). Exposes clean async actions with explicit loading, progress, cancellation, and error toast feedback.
- **Input Validation & Safety**: CSV mapper validates column types and surfaces exact row-level errors before commit; strategy parameter inputs clamp/validate against typed ranges; strategy code compiles inside a guarded sandbox with explicit error reporting line numbers; dataset deletion checks run/report foreign-key references before proceeding.
- **Worker Cancellation & Partial Integrity**: Every long-running backtest or optimization job tracks a `runId` and cooperative abort token; cancelling transitions status to `cancelled` and preserves completed bars/variants cleanly without corrupting prior datasets or runs.
- **Independent Verification Suite**: The Golden Test runner executes deterministic fixtures with hand-verified expected ledgers inside the engine and displays pass/fail diffs across all 10 Blueprint §12.1 scenarios, giving immediate mathematical proof of correctness inside the app.
- **Dependencies to Install on Build**: `lightweight-charts` (candlestick & volume charting) and `recharts` (equity, drawdown, distribution, scatter, and Monte Carlo charts). Existing `lucide-react`, `tailwindcss`, and `react` packages cover icons, styling, and UI state.

### Planned End-to-End Verification Checklist

1. Build & type-check cleanly via compilation and lint checks with zero errors.
2. Verify all 10 navigation views render cleanly at `1440px` desktop density with dark charcoal + orange visual restraint, tabular numerals, zero static pills, and zero broken handlers.
3. Verify all **10 Golden Test Scenarios** pass and reconcile to the exact cent.
4. Verify CSV Import Wizard ingests custom rows, flags injected anomalies (duplicate timestamps, OHLC violations, missing bars), computes deterministic SHA-256 fingerprints, and persists across page reloads.
5. Verify live Strategy Editor executes modified strategy logic, updates signal preview, catches look-ahead/syntax issues, and downloads a valid `.py` strategy specification.
6. Verify Backtest → Optimization (with chronological IS/OOS & Walk-Forward) → Portfolio → HTML/CSV/JSON Report export flows end-to-end.
