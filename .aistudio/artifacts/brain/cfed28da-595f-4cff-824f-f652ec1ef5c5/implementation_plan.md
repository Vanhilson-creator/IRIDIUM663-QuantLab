# US Equities & ETFs Integration (Alpaca)

Add first-class US equities and ETFs to **IRIDIUM663 QUANT LAB** powered by Alpaca's current Market Data and Trading APIs, built in gated stages with zero changes to existing futures or CFD calculations and test results. Every historical feed, adjustment setting, corporate action, regulatory rule, and modeling limitation is explicit and auditable.

## User Review & Critical Decisions

> [!IMPORTANT]
> Stage 4 (Release) is paused as requested. No application code will be changed until you approve this plan and say "continue" after each stage.

- **Alpaca Plan & SIP Access (Recommended Default: `sip` for backtests, explicit fallback only with warning)**: Historical backtests request `feed=sip` (consolidated all-US-exchange tape) by default. If your Alpaca tier lacks real-time SIP entitlement for live streaming or recent bars, the UI reports the exact entitlement response rather than silently substituting `iex` (which only reflects ~2–3% of US equity volume). You can explicitly choose `iex` or `delayed_sip` for live paper monitoring, clearly labeled.
- **Regulatory Margin Regime (Confirmed)**: Follows **SR-FINRA-2025-017** (SEC-approved April 14, 2026; effective June 4, 2026; broker transition through October 20, 2027). The legacy **$25,000 Pattern Day Trader (PDT) equity rule and 4-day-trades-in-5-days counter are NOT applied**. Margin accounts use configurable **$2,000 Reg T minimum equity**, **2x overnight buying power**, up to **4x intraday buying power**, and **real-time intraday margin excess / deficit monitoring** (with optional user-defined house minimums).
- **Zero-Order Safety Boundary (Confirmed)**: Live Alpaca WebSocket data feeds the **Paper Desk only** (labeled `IEX` or `SIP` or `DELAYED SIP`). Order placement stays permanently disabled. Fill journal imports are strictly read-only.
- **Localhost & Credentials**: Alpaca API key ID and secret key live exclusively in server-side environment variables (`APCA_API_KEY_ID`, `APCA_API_SECRET_KEY`, optional `APCA_TRADING_BASE_URL` defaulting to paper API) — never sent to or editable in the browser.

---

## 1. Overview & Core Concept

- **What It Does**: Adds a dedicated **US Equities / ETFs** asset pipeline covering historical SIP bar downloads with corporate actions, dual-basis simulation (raw traded prices for sizing/filters/fills + adjustment factors for look-back indicators and split/dividend cash accounting), equity execution mechanics (whole/fractional shares, SEC/TAF/CAT regulatory sell fees, spread/slippage, volume participation limits, shortability & borrow costs, halts, gaps, regular vs. extended hours, NYSE/Nasdaq early closes), current intraday margin rules, watchlists with portfolio-level risk and survivorship-bias warnings, read-only live Paper Desk streaming, and read-only Alpaca fill reconciliation.
- **Target Audience**: Quantitative researchers and active equity/ETF traders using IRIDIUM663 QUANT LAB to test and validate intraday and swing strategies alongside existing futures and CFD desks.
- **Key Value**: One deterministic research workflow from symbol download to strategy execution, validation, live paper observation, and real-fill slippage comparison — with honest disclosure of every assumption historical OHLCV bars cannot verify.

---

## 2. User Experience & Visual Design

### End-to-End Market Data to Backtest Flow
1. **Market Data → Alpaca (Equities / ETFs)**:
   - Enter a single symbol (or comma-separated watchlist) such as `AAPL`, `SPY`, or `QQQ`.
   - Select **Date range**, **Timeframe** (`1m`, `5m`, `15m`, `1h`, `1d`), **Feed** (`sip` default for backtests; `delayed_sip` / `iex` selectable with warning), **Adjustment** (`raw`, `split`, `dividend`, `spin-off`, `all` — explicitly requested and stored with the dataset), and **Session** (`Regular 09:30–16:00 ET` or `Extended 04:00–20:00 ET`).
   - Click **Download** to stream live progress: cache lookup, paginated bar fetch (`limit=10000` with `next_page_token`), rate-limit backoff status (if HTTP 429 occurs), corporate action fetch (`forward_split`, `reverse_split`, `unit_split`, `cash_dividend`, `stock_dividend`, `spin_off`), asset metadata lookup (`shortable`, `easy_to_borrow`, `fractionable`), and automated Data Gate checks.
   - Save the dataset to local IndexedDB with full provenance (feed, adjustment, session filter, corporate action count, SHA-256 fingerprint, UTC timestamp).
2. **Backtest & Strategy IDE**:
   - Saved equity/ETF datasets appear directly inside the Backtest selector alongside futures and CFDs.
   - Built-in strategies and custom rule-builder strategies run seamlessly on equity/ETF bars with dedicated **Equity Execution & Margin** controls (share mode: whole vs. fractional, commission/fee schedule including SEC/TAF/CAT sell-side regulatory fees, spread bps & slippage, max % of bar volume, short locate/borrow rate override, cash vs. Reg T / Rule 4210 intraday margin multipliers, RTH vs. extended hours).
   - Every run health panel displays passed/warned/blocked equity data checks plus a clear **Historical Modeling Limits** disclosure.
3. **Universe, Watchlists & Portfolio Risk**:
   - Single-symbol mode first, expandable to saved watchlists and multi-symbol portfolio backtests with aggregate gross/net exposure, sector/concentration caps, and intraday buying power tracking.
   - Displays a persistent, explicit **Survivorship Bias Warning** whenever symbols are selected from a current-day watchlist without point-in-time constituent history.
4. **Paper Desk (Live Alpaca Feed)**:
   - Connects server-side to `wss://stream.data.alpaca.markets/v2/sip`, `v2/iex`, or `v2/delayed_sip` (respecting Alpaca's 1-concurrent-connection limit per tier).
   - Explicitly labels the chart and status bar with `LIVE · SIP`, `LIVE · IEX`, `DELAYED SIP`, or `STALE`. Strictly read-only — zero order placement controls.
5. **Journal (Read-Only Fill Comparison)**:
   - Pulls executed fills from Alpaca (`GET /v2/account/activities?activity_types=FILL`) through the server proxy (read-only).
   - Matches actual fill timestamps, quantities, and prices against expected backtest/paper trades and reports entry/exit slippage in dollars, bps, and cents/share, plus partial-fill drift.

### Visual Identity & Terminal Consistency
- Reuses IRIDIUM663 QUANT LAB's existing flat near-black terminal palette (`--t-bg`, `--t-panel`, `--t-titlebar`, `--t-border`), **amber** section headings (`--t-accent`), crisp **white** data (`--t-text`), **cyan** historical/provenance badges (`--t-cyan`), and **green/red strictly for gains/losses paired with `▲/▼` and `+/-` signs**.
- Preserves clean **IBM Plex Mono** right-aligned tabular numbers, `UTC / ET` timezone labeling, and the clean light `@media print` theme.
- Clear loading progress bars, empty states (including missing API key instructions referencing `.env.example`), rate-limit wait indicators, and inline error notices — never inventing tickers, simulated quotes, or decorative animations.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Dual Price Basis for Corporate Actions**:
  - *Chosen Approach*: Always download and cache **`raw` traded bars** alongside **corporate action events** from `/v1/corporate-actions` (plus record the user's requested `adjustment` mode for display/indicator metadata). During backtesting, **position sizing, price filters (e.g., min share price $5), limit/stop triggers, and fills use raw prices that actually traded at that timestamp**, while **look-back indicators adjust backward cleanly across split ratios and cash dividend ex-dates** and **open positions update share counts (splits) and cash balances (dividends / in-lieu cash)** with zero fake P&L spikes.
  - *Why*: Purely `all`-adjusted bars distort historical share prices (breaking `$5` penny-stock filters, share-count rounding, and volume participation), while purely `raw` bars create bogus -50% crash signals on 2-for-1 splits. Combining both is the institutional standard.
  - *Alternative Considered*: Running exclusively on Alpaca's pre-adjusted `adjustment=all` bars. Rejected because it breaks real-time position sizing and price-based filters.

- **Decision 2 — Explicit Feed & Rate-Limit Governance**:
  - *Chosen Approach*: Track `feed` (`sip`, `iex`, `delayed_sip`), `adjustment`, and `session` inside every dataset manifest, run summary, status bar, and report footer. Monitor Alpaca's `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers (Free: 200 req/min; Paid: 10,000 req/min) and honor HTTP `429` with `X-RateLimit-Reset` / exponential backoff + jitter.
  - *Why*: Prevents silent mixing of `iex` partial-volume bars with `sip` consolidated bars and ensures long `1m` downloads finish reliably without crashing.

- **Decision 3 — Exact US Equity Calendar (DST-Aware, No Approximation)**:
  - *Chosen Approach*: Pair a deterministic US equities NYSE/Nasdaq holiday & early-close calendar (09:30–16:00 ET RTH, 04:00–20:00 ET extended, 13:00 ET early closes such as day after Thanksgiving, Christmas Eve, July 3 when applicable) with optional enrichment from Alpaca `GET /v2/calendar` when keys are configured.
  - *Why*: Guarantees deterministic offline tests and accurate gap/halt/early-close classification even without live API access.

- **Decision 4 — Honest Historical Modeling Boundaries**:
  - *Chosen Approach*: Document and display in the Run Health panel what bar-level historical data **cannot** accurately model:
    - Exact LULD (Limit Up-Limit Down) / exchange regulatory halt start & resume seconds (approximated via zero-trade gaps within active RTH).
    - Historical daily **short locate availability & variable HTB borrow rates** (Alpaca `/v2/assets` reflects *current-day* `shortable` / `easy_to_borrow`, not historical point-in-time borrow; ETB uses $0 default on Alpaca while HTB requires user-supplied annualized borrow % assumption).
    - True historical **NBBO bid/ask spread** on OHLCV-only bars (modeled via configurable bps/cent spread proxy unless quote data is supplied).
    - Intraday queue priority for **limit-order partial fills** and **odd-lot/auction imbalances**.
    - Exact corporate-action **payment timing** vs. ex-date accrual, fractional-share cash-in-lieu rounding nuances, and **point-in-time delisted symbols** (survivorship bias).

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System Architecture Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  Browser Client (React + Vite + IndexedDB · Zero API Keys)                 │
│                                                                            │
│  Market Data View ────► Alpaca Download Panel (symbol, dates, tf, feed,    │
│  (Progress + QA)        adjustment, session, rate-limit backoff, cache)    │
│         │                                                                  │
│         ▼                                                                  │
│  Equity Calendar & Data Gate ──► Validates OHLC, order, duplicates,        │
│  (NYSE/Nasdaq DST + early        gaps/halts, splits, extended vs RTH       │
│   closes + survivorship flag)                                              │
│         │                                                                  │
│         ▼                                                                  │
│  IndexedDB Datasets ──────────► Strategy IDE & Backtest Engine             │
│  (bars + corp actions +          • Dual-basis (raw fills + adj indicators) │
│   feed/adjustment metadata)      • Whole/fractional shares, vol % cap      │
│                                  • SEC/TAF/CAT sell fees, short borrow     │
│                                  • Rule 4210 intraday margin (no $25k PDT) │
│                                  • Futures & CFD paths untouched           │
│         │                                                                  │
│         ├──► Watchlists & Portfolio Risk (survivorship warning)            │
│         ├──► Paper Desk Live Stream (SSE from server · IEX/SIP/DELAYED)    │
│         └──► Read-Only Fill Journal (actual fills vs expected trades)      │
└───────────────────────────┬────────────────────────────────────────────────┘
                            │ localhost-only /api/alpaca/* proxy
┌───────────────────────────▼────────────────────────────────────────────────┐
│  Node/Express Server (server.ts · Process Env Keys Only)                   │
│                                                                            │
│  • Auth headers: APCA-API-KEY-ID / APCA-API-SECRET-KEY                     │
│  • Historical bars proxy + local disk cache (.alpaca-cache/)               │
│  • Corporate actions proxy + cache (splits, dividends, spin-offs)          │
│  • Asset metadata & market calendar proxy (shortable/ETB/fractionable)     │
│  • Single shared WebSocket relay for Paper Desk (avoids 406 conn limit)    │
│  • Read-only account activities (FILL) proxy (no POST/DELETE order routes) │
│  • Rate-limit header tracking + 429 exponential backoff with jitter        │
└───────────────────────────┬────────────────────────────────────────────────┘
                            │ HTTPS / WSS (allowlisted alpaca.markets hosts)
                            ▼
              data.alpaca.markets / paper-api.alpaca.markets
```

### Data Model & State Concepts
- **Equity Dataset Metadata**: Extends existing dataset provenance with `feed` (`sip` | `iex` | `delayed_sip`), `adjustment` (`raw` | `split` | `dividend` | `spin-off` | `all`), `session` (`RTH` | `ETH`), `vwap` / `tradeCount` per bar, embedded `corporateActions[]` (splits & cash dividends with `exDate`, `payableDate`, `oldRate`, `newRate`, `rate`), `assetFlags` (`shortable`, `easyToBorrow`, `fractionable` with timestamp noting current-day snapshot), and `cacheKey` / `fileHash`.
- **Equity Execution & Margin Config**: Applies solely when `instrument.assetClass` is `'equity'` or `'etf'` — **never modifies futures or CFD calculation branches**. Includes whole/fractional share toggle, commission/fee mode, SEC/TAF/CAT regulatory sell-fee schedule (configurable rates so regulatory adjustments never require code edits), spread bps + slippage, max participation % of bar volume (producing partial fills or no-fills), short locate/borrow annualized rate (with explicit ETB `$0` default vs. HTB override), halt/gap handling, session filter, and **Rule 4210 Intraday Margin** settings (`accountMinEquity: 2000`, `overnightLeverage: 2`, `intradayLeverage: 4`, `maintenanceMarginPct: 25`, optional house margin overrides, **zero $25k PDT / 4-trade counter**).
- **Fill Journal Record**: Stores imported read-only Alpaca `FILL` rows (`activityId`, `orderId`, `symbol`, `side`, `qty`, `price`, `transactionTimeUtc`) paired with matched backtest/paper execution metrics (slippage `$`, `bps`, fill completeness).

### Security & Reliability Safeguards
- **Server-Side Keys Only**: Alpaca credentials are read strictly from `process.env` on the Express server, with blank placeholders added to `.env.example` — never exposed to client bundles, browser storage, or logs.
- **Strict Host Allowlisting & Cache Confinement**: Server proxy routes validate symbols, timeframes, dates, and feeds against strict allowlists, target only official Alpaca endpoints, reject any order-placement requests, and keep disk cache files strictly inside `.alpaca-cache/` (excluded from Git via `.gitignore`).
- **Backpressure, Determinism & Reconciliation**: Historical downloads handle pagination and `429` rate limits cleanly; corporate-action cash flows and share splits are included directly in the existing post-run equity reconciliation assertion so `starting capital + closed P&L + open P&L + dividends - fees - borrow costs = final equity`.

---

## 5. Staged Delivery Plan (Stop for "continue" After Each Stage)

| Stage | Scope | Verification Gate |
|---|---|---|
| **Stage A — Server Proxy, Cache & Data Model** | Add `.env.example` vars, `.gitignore` `.alpaca-cache/`, server-side Alpaca service (bars with pagination/rate-limit/cache, corporate actions, asset metadata, calendar), and Market Data download UI (symbol, date range, `1m/5m/15m/1h/1d`, feed `sip` default, adjustment, session, live progress, equity Data Gate checks). | Type-check, build, existing 97/97 tests pass, plus new unit tests for Alpaca pagination/parsing/cache/equity calendar & gate. |
| **Stage B — Corporate Actions, Equity Execution & Intraday Margin Engine** | Add dual-basis equity simulation (raw traded prices for sizing/filters/fills + backward-adjusted look-back indicators), split/dividend accounting reconciled into equity, whole & fractional shares, SEC/TAF/CAT sell fees, spread/slippage, volume participation limits (partial/no fills), short borrow/locate flags, halt/gap/RTH/extended/early-close handling, and **Rule 4210 intraday margin** (no $25k PDT rule). Add dedicated **Equity & ETF Golden Tests**. | All 97 existing futures/CFD tests unchanged and green + new equity tests (splits, dividends, short costs, gaps through stops, partial & no fills, intraday margin). |
| **Stage C — Universe, Watchlists, Live Paper Feed & Read-Only Fill Journal** | Wire equity/ETF datasets into Backtest & Strategy IDE (built-in + custom rules), add multi-symbol watchlist & portfolio risk view with survivorship-bias warning, add server-relayed Alpaca WebSocket live feed to Paper Desk (`LIVE · SIP` / `LIVE · IEX` / `DELAYED SIP`, zero order placement), and add read-only Alpaca `FILL` import & backtest-vs-actual slippage comparison in Journal. | Type-check, build, all golden tests pass (futures + CFD + equities + live feed + journal matching), verified honest UI disclosures and limitations panel. |
| **Stage D — Resume Release Readiness (on hold until approved)** | Resume original release tasks (clean install check, typed-confirmation "Start fresh" with backup, README + Known Limitations page including Alpaca/equity historical limits). | Full clean verification pass. |
