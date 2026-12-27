# IRIDIUM663 QUANT LAB — Reliability Pass

A focused reliability pass that hardens market-data validation, roll pricing failure handling, end-to-end ledger reconciliation, look-ahead verification, and transparent run-health reporting—with zero new product features and no silent repairs or altered golden expectations.

## User Review & Critical Decisions

> [!IMPORTANT]
> **Strict Severity Policy & No Silent Changes**
> - **Already completed on rolls**: The single roll index has already been replaced with a full data-driven roll schedule, same-timestamp close/reopen with costs on both legs, shifted stops/targets, and difference-adjusted lookback indicators with unadjusted fills. The remaining roll gap addressed here is **failing the run cleanly when either contract's price is missing, non-finite, or non-positive**.
> - **Expected test values stay locked**: No existing expected test result will be altered just to pass. Any discrepancy surfaced by the stricter Data Gate or Reconciliation check will be reported and explained explicitly before deciding on any change.

- **Blocking vs Warning Data Gate** *(Recommended default)*:
  - **Block run (`FAILED`)**: Non-parseable or duplicate timestamps, out-of-order timestamps, impossible OHLC relationships, non-positive/non-finite prices, off-tick prices exceeding floating-point tolerance when a valid tick size exists, and missing prices at a roll boundary.
  - **Warn and continue (`WARN`)**: Unexpected trading-session gaps, unexplained single-bar price jumps outside roll boundaries, DST/session label mismatches, volume outliers, and missing provenance metadata.
  - **Informational (`PASSED` / `INFO`)**: Quiet minutes with no trades, zero-volume bars, scheduled CME daily maintenance halts, weekends, holidays, and holiday early closes.
- **Unexplained Jump Threshold** *(Recommended default)*: Flag non-roll bar-to-bar jumps exceeding both **5%** and **10×** the rolling median bar range (whichever is stricter), avoiding false warnings on normal volatile opens while still catching corrupted prints or unannotated rolls.
- **Open-Position Reconciliation Basis** *(Recommended default)*: Reconcile `finalEquity` directly via `startingCapital + closedTradeNetPnl + openPositionUnrealisedPnl + openPositionEntryFees + openPositionSwap` (where `openPositionEntryFees` is negative) and separately verify `fillFeesTotal === closedTradeFeesTotal + abs(openPositionEntryFees)` so every fee and slippage dollar is proven to be charged **exactly once**.
- **Where the Data & Run Health Panel Appears** *(Recommended default)*: Reuse one compact health panel inside Strategy Summary, Analytics, and the Tear Sheet / HTML report export so every view reads the exact same saved health verdict.

## 1. Overview & Core Concept

- **What It Does**: Adds an automated pre-flight Data Gate before every backtest, strict roll-price failure handling, unified full-equity reconciliation shared by every screen and export, look-ahead invariance testing, hand-calculated end-to-end tests, and a consolidated Data & Run Health report showing what **Passed**, **Warned**, **Failed**, or was **Not Checked**.
- **Target Audience / Persona**: Quant researcher verifying that every backtest number is trustworthy, reproducible, and free of hidden data errors, double-counted costs, or future-bar leakage before trusting results or exporting decks.
- **Key Value**: Turns implicit engine assumptions into explicit, auditable pass/fail checks with zero silent repairs and one canonical source of truth across UI and exports.

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Pre-Run Data Gate Block**: When a user starts a backtest on a dataset with a blocking error (e.g., duplicate timestamp, impossible OHLC, off-tick price, or missing roll price), the run stops immediately with status `failed`, surfaces the exact error reason and offending timestamp/row count, and records the full Health Report without modifying or repairing a single bar.
  2. **Pre-Run Warning Run**: When only minor warnings occur (e.g., unexpected gap, unexplained non-roll jump, session/DST mismatch), the backtest completes and attaches prominent warning items to the run's Health Report and header banner.
  3. **Run Health Inspection**: Opening any run in Strategy Summary or Analytics displays the **Data & Run Health** panel with a compact summary row (counts of `PASSED`, `WARN`, `FAILED`, `NOT CHECKED`) and expandable rows detailing each check, measured value, threshold, and reason.
  4. **Consistent Exports**: Tear Sheet, Pitch Deck, and HTML/CSV report exports read the exact same reconciliation breakdown and Health Report stored on the run—eliminating divergence between closed-only and open-position totals.
- **Visual Identity & Theme**:
  - *Aesthetic Direction*: Dense, institutional quant terminal consistent with existing IRIDIUM663 panels.
  - *Color Palette & Mood*: Reuse existing semantic theme tokens (`--t-panel`, `--t-border`, `--t-gain`, `--t-warn`, `--t-loss`, `--t-muted`, `--t-text`, `--t-accent`)—color reserved strictly for status meaning and always paired with a text label and icon.
  - *Typography & Hierarchy*: Monospace tabular numerals for money, diffs, tick remainders, and counts; uppercase micro-headers matching existing terminal panels.
  - *Component Styling & Layout*: Zero-clutter collapsible panel defaulting to **collapsed** when all checks pass, and **auto-expanded** whenever any check fails or warns.
- **Interactive Feedback & Motion**: Clear inline failure banners when the Data Gate or roll-price check stops a run, explicit tooltip explanations per health check, and exact `"NOT CHECKED"` labels with reasons (e.g., tick check skipped when instrument tick size is unset, or look-ahead check marked as test-suite verified rather than re-run live per UI click).

## 3. Key Product Decisions & Trade-Offs

- **Block Hard Errors Inside the Engine (Not Only in UI)**
  - *Chosen Approach*: Run the Data Gate and roll-price integrity check directly inside the core backtest execution path so UI runs, batch matrices, optimizations, walk-forwards, and automated tests all inherit identical protection.
  - *Why*: Prevents any secondary code path from silently running on corrupted bars or missing roll prices.
  - *Alternatives Considered*: Validating only during dataset import—rejected because imported/synthetic fixtures or date-filtered slices can still contain errors at runtime.
- **Single Canonical Reconciliation Object**
  - *Chosen Approach*: Compute one structured reconciliation breakdown at the end of every run (covering closed P&L, open unrealized P&L, open entry fees, closed vs open swap, fill-to-trade fee equality, and residual cents diff) and consume it in Analytics, Strategy Summary, Pitch Deck, Tear Sheet, and HTML reports.
  - *Why*: Fixes the subtle open-position discrepancy where closed-trade net P&L plus gross unrealized P&L omitted entry fees and accrued swaps on still-open positions.
  - *Alternatives Considered*: Letting each view recompute P&L locally—rejected because duplicated math drifts silently.
- **Zero Silent Repairs**
  - *Chosen Approach*: Off-tick prices, duplicates, session mismatches, and missing roll prices are flagged or blocked verbatim; nothing is snapped, interpolated, deduplicated, or filled inside the engine.
  - *Why*: Silent repair hides real feed defects and produces unreproducible research results.
- **Explicit "Not Checked" State**
  - *Chosen Approach*: Checks that cannot run (e.g., no roll schedule present, no live order feed check on historical runs, missing instrument tick size, or skipped look-ahead perturbation) render as `NOT CHECKED` with the reason rather than green checkmarks.
  - *Why*: A missing check must never masquerade as a passed check.

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

- **Architecture & Component Diagram**:

```text
┌──────────────────────────────────────────────────────────────────────┐
│                   Market Data & Roll Inputs                          │
│         (Bars · Dataset Manifest · Roll Events · Instrument)         │
└───────────────────────────────┬──────────────────────────────────────┘
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│                   Pre-Run Data & Roll Gate                           │
│  • Duplicates & Monotonic Order   • Off-Tick Price Check             │
│  • Impossible / Non-Positive OHLC • Unexplained Non-Roll Jumps       │
│  • CME Calendar Gaps / Holidays   • DST & Session Label Check        │
│  • Roll Schedule Price Integrity (fail clearly if old/new missing)   │
│                 [Block on ERROR · Warn on WARNING]                   │
└───────────────────────────────┬──────────────────────────────────────┘
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│                     Deterministic Backtest Engine                    │
│  • Unadjusted prices for ALL fills, stops, targets, and MTM equity   │
│  • Difference-adjusted prior bar history for lookback indicators     │
│  • Same-timestamp roll close/reopen with dual costs & shifted stops  │
└───────────────────────────────┬──────────────────────────────────────┘
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│            Canonical Reconciliation & Run Health Builder             │
│  startingCapital + closedNetPnl + openUnrealised + otherCashItems    │
│  = finalEquity  &  sum(fillFees) = sum(closedFees) + openEntryFees   │
│  Health Items: PASSED │ WARN │ FAILED │ NOT CHECKED (with reasons)   │
└───────┬───────────────────────┬──────────────────────────┬───────────┘
        ▼                       ▼                          ▼
  Strategy Summary       Analytics & Pitch Deck     Reports & Tear Sheet
  (Health Panel UI)       (Same Health & Recon)      (Same Health & Recon)
```

- **Data Model & State**:
  - **Roll Integrity Check**: Validates every entry in the derived roll schedule has finite, positive `oldPrice` and `newPrice`; if either is missing on an explicit roll event, roll flag, or contract transition, the run aborts cleanly with `status: 'failed'`, an explicit message naming the bar index, timestamp, and contracts involved, and a `ROLL_PRICE_MISSING` health entry.
  - **Pre-Run Data Gate Report**: Extends dataset quality checking with off-tick detection (respecting instrument `tickSize` / CFD `pointSize` with float tolerance), unexplained jump detection (excluding annotated roll boundaries), and exact `America/New_York` DST/session label verification. Returns `blocked: boolean`, `errors[]`, `warnings[]`, and structured check items.
  - **Canonical Reconciliation Report**: Stored on every run's metrics containing `startingCapital`, `closedGrossPnl`, `closedFees`, `closedSlippage`, `closedSwap`, `closedNetPnl`, `openUnrealisedPnl`, `openEntryFees`, `openSwap`, `otherCashItems`, `finalEquity`, `expectedFinalEquity`, `diffCents`, `fillFeeSum`, `accountedFeeSum`, `costsChargedOnce`, and `passed`.
  - **Run Health Report**: Stored on every run summary as an ordered array of check records (`id`, `category`, `label`, `status: 'passed' | 'warn' | 'failed' | 'not_checked'`, `summary`, `detail`), covering data integrity, DST/session alignment, roll pricing, ledger reconciliation, cost-once verification, open-position disclosure, holdout lock state, and data provenance.
- **Interactive Component & State Mapping**:
  - **Backtest Runner / Batch Matrix**: Calls the engine directly; when `status === 'failed'` due to Data Gate or missing roll price, displays the blocking check list immediately without discarding diagnostics.
  - **Reusable Data & Run Health Panel**: Reads `run.metrics.healthReport` and `run.metrics.reconciliation` (with graceful `"NOT CHECKED — legacy run predates reliability checks"` fallback for older stored runs), supports expanding/collapsing details, and renders identical status rows in Strategy Summary, Analytics, and Tear Sheet/HTML exports.
  - **Pitch Deck & Tear Sheet Reconciliation**: Switch to consuming the canonical reconciliation object (falling back cleanly to the existing formula only for legacy runs without the new field) so closed P&L, open P&L, open entry fees/swap, and total account P&L always reconcile to the penny.
- **Verification & End-to-End Test Suite**:
  - **Two-Roll Schedule + Missing Roll Price**: Verify existing two-roll known-gap case (`+50`, `-30`) stays green with exact hand-calculated fees and adjusted indicators, plus a companion test proving a missing/NaN roll price fails the run with a clear reason.
  - **Gap Through a Stop**: Hand-calculated end-to-end test where price gaps past the stop at the bar open, confirming execution at the open (plus exact slippage/fees), not at the bypassed stop price, with exact ledger reconciliation.
  - **Holiday Early Close**: Hand-calculated end-to-end test spanning a real CME early-close date (e.g., 13:00 ET / 13:15 ET halt), verifying session labels, trade execution, reconciliation, and zero false unexpected-gap warnings.
  - **No Look-Ahead Invariance**: Run a strategy using multi-bar lookback indicators (including across a roll boundary) on baseline bars, mutate/corrupt every bar strictly after cutoff `k`, re-run, and assert identical signals, order events, fills, and trades on all bars `<= k`.
  - **Open-Position Reconciliation**: Hand-calculated test ending with an open futures or CFD position carrying entry fees (and swap), verifying `startingCapital + closedNetPnl + openUnrealisedPnl + otherCashItems === finalEquity` and `costsChargedOnce === true`.
  - **Data Gate Blocking vs Warning**: Verify duplicates, impossible OHLC, and off-tick prices block runs; verify unexplained non-roll jumps and session/DST mismatches warn without blocking; verify quiet 1m bars and scheduled halts pass cleanly.
