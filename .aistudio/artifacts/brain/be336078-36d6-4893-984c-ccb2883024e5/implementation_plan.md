# Staged Plan: Unified Strategy Format, Presets & Plain-English Editing

> **Execution Rule:** Build strictly one stage at a time and pause for your `"continue"` after each stage is verified. Existing strategy definitions, backtest engines (default behavior), and all **121 existing golden tests** remain unchanged.

---

## Architecture Overview

```text
  Plain English Input          Structured Form Editor          Preset Library
  ("take half at 1R...")       (all 5 field groups)            (new + existing)
            |                           |                             |
            v                           |                             |
  +----------------------------+        |                             |
  | Server-Side AI Translator  |        |                             |
  | (gemini-helium, JSON only, |        |                             |
  |  stateless, no code gen)   |        |                             |
  +----------------------------+        |                             |
            |                           |                             |
            +---> Clarifying questions (vague terms, never guessed)   |
            +---> Unsupported capabilities list (honest limits)       |
            +---> Proposed field patch + readback + before/after diff |
            |     (applied ONLY after explicit user confirmation)     |
            v                           v                             v
  +-------------------------------------------------------------------+
  |               Unified Strategy Spec (Single Format)               |
  |   Setup & Filters | Entry | Management | Risk | Costs             |
  |   + Safety Validator (conflicts, mandatory stop / "no stop" ack)  |
  +-------------------------------------------------------------------+
            |
            v
  +-------------------------------------------------------------------+
  |      Deterministic Compiler -> Existing Backtest Engines          |
  |  (Futures/CFD Engine & Equity Engine — zero AI code execution)    |
  |  Optional additive rules (off by default -> 0 drift on old runs)  |
  |  Holdout lock ALWAYS remains sealed                               |
  +-------------------------------------------------------------------+
            |
            v
  +-------------------------------------------------------------------+
  | Immutable Version Archive + Side-by-Side Diff + Undo + DSR Log    |
  | (stores original prompt text; every tested version counts in DSR) |
  +-------------------------------------------------------------------+
```

---

## Stage 1 — Unified Strategy Format, Safety Validator & Optional Engine Support

Every preset and custom strategy shares one editable, typed format across five sections:

| Section | Editable Fields |
|---|---|
| **Setup & Filters** | Session (`RTH`, `ETH`, `London`, `NY`, `ALL`), timezone (default `America/New_York`), allowed weekdays (`Mon`–`Fri`), entry time window (start/end), trend filter (EMA/SMA/HTF direction), volume filter (minimum / relative volume ratio), volatility filter (ATR or Bollinger width bounds) |
| **Entry** | Trigger type (declarative indicator/price condition), order type (`market`, `limit`, `stop`), order expiry (bars or end-of-window), direction (`long_only`, `short_only`, `both`) |
| **Management** | **Exit Mode** (`target_only`, `eod_flatten_only`, `target_or_eod`), stop-loss (price offset, ticks, %, ATR multiple, or R-multiple), take-profit target(s) (fixed offset, ATR, or R-multiple), partial exits (fraction closed at R/target level), breakeven move (trigger in R/ticks + optional offset), trailing stop (fixed, ATR, or swing-based), time-based exit (max bars held / cutoff clock time), scaling (max add-ons & spacing; disabled by default) |
| **Risk** | Risk per trade (% equity or fixed $), position sizing mode (fixed size or risk-based), max trades per day, daily loss limit, consecutive-loss lockout (stop trading for the day/run after N losses) |
| **Costs** | Commission/fees per side, spread assumption, slippage (ticks/bps) |

**Exit Mode Selector (Requested Addition)**
- **Target Set (`target_only`)**: Position stays open across sessions until target, stop, trailing, or manual exit hits.
- **EOD Flatten (`eod_flatten_only`)**: No fixed take-profit target; position flattens automatically at the session close (respecting NY early closes for equities and CME session close for futures).
- **Target or EOD (`target_or_eod`)**: Closes at whichever happens first — target set or session-end flatten.

**Additive Deterministic Engine Support (Off by Default)**
- Add optional, backward-compatible hooks for: weekday filter, entry time window cutoff, relative volume & volatility filters, partial exits at R-multiples, breakeven shift at R-multiples, ATR/fixed trailing stop, max-bars / clock-time exit, scaling/add-ons, consecutive-loss lockout, and explicit Exit Mode handling (`target_only`, `eod_flatten_only`, `target_or_eod`).
- Existing strategies and runs that do not supply these fields execute the exact same code path with **zero change** to existing results.
- Keep holdout sealing enforced identically across futures, CFDs, and equities (single-symbol and portfolio).

**Safety Validator**
- Reject conflicting or impossible rules before saving or running (e.g., entry window end before start, target inside stop or negative R, partial exit fractions totaling > 100%, `eod_flatten_only` paired with a mandatory target unless cleared, `target_only` with no target set, invalid weekday set, negative costs/slippage, scaling > 1 without spacing, breakeven trigger beyond final target).
- Require either a protective stop-loss OR an explicit **"I understand this strategy has no stop-loss"** confirmation checkbox stored on the version.

**Honest Engine Limits (Always Disclosed)**
- Order-book / DOM liquidity, queue priority, tape / Level-2 volume delta, footprint imbalance, tick-by-tick intra-bar path simulation, options chains / Greeks, multi-leg spreads, news/sentiment NLP triggers, and real-time broker-side OCO contingencies are **not supported** by the deterministic bar engine. When requested in plain English, the editor explicitly lists them as unsupported rather than approximating silently.

**Stage 1 Verification:** Schema & validator unit checks, backward-compatibility check (all 121 existing tests pass unchanged), and `compile_applet` + lint check. **Wait for `"continue"`.**

---

## Stage 2 — Missing Strategy Presets (Zero Duplicates, Honest Disclosures)

Existing preset audit against what is already in the app:

| Requested Preset | Current Status | Stage 2 Action |
|---|---|---|
| **Opening Range Breakout** | Already exists (futures ORB + equity ORB) | **Do not duplicate.** Map metadata into the unified format viewer without changing existing code/results. |
| **VWAP Mean Reversion** | Already exists (shared futures/CFD preset) | **Do not duplicate.** Leave legacy untouched. |
| **EMA Trend Pullback** | Name exists, but legacy logic is a dual EMA crossover | **Keep legacy untouched.** Add a separate **True EMA Trend Pullback** preset (per your choice). |
| **RSI Mean Reversion** | Exists only as an equity-engine built-in | **Keep equity built-in.** Add shared **RSI Mean Reversion** preset for futures/CFDs (per your choice). |
| **ORB Break-and-Pullback** | Missing | **Add** (futures & equities; skipped for 24h FX CFDs). |
| **VWAP Pullback** | Missing | **Add** (futures & equities; noted for CFDs that lack centralized exchange volume). |
| **Previous Day High/Low Breakout** | Missing | **Add** (futures, equities, CFDs). |
| **Gap Continuation** | Missing | **Add** (equities & session-based futures; skipped for continuous FX CFDs). |
| **Gap Fade** | Missing | **Add** (equities & session-based futures; skipped for continuous FX CFDs). |
| **Bollinger Squeeze Breakout** | Missing | **Add** (futures, equities, CFDs). |

**Each new preset uses the Unified Strategy Format and clearly documents:**
- Core idea (neutral description — **zero claims of profitability or edge**).
- Exact deterministic entry, filter, exit mode, management, risk, and cost rules.
- Default parameter values (explicitly editable, with conservative stop-loss defaults).
- **When it is expected to fail** (e.g., choppy range days for breakouts, strong runaway trend days for fades/mean reversion, low-volume holiday sessions, post-earnings/macro shock gaps).
- Asset-class applicability badges (Futures, Equities, CFDs where sensible).

**Stage 2 Verification:** Every new preset runs cleanly through the deterministic compiler on hand-made bars with known trades (entry bar, fill price, stop/target/EOD flatten exit, PnL), no look-ahead test passes, and all 121 existing tests stay unchanged. **Wait for `"continue"`.**

---

## Stage 3 — Server-Side Plain-English Strategy Editor

Translate natural language (e.g., *"take half off at 1R, move the stop to breakeven, no entries after 11:30 New York, max 2 trades a day, flatten at EOD"*) strictly into typed field patches.

- **Server-Side AI Endpoint:** Uses `@google/genai` with `gemini-helium` via `ai.interactions.create()`, stateless (`store: false`), strict structured JSON output schema, server-side environment key only (no API key UI), explicit error display if the service is unavailable or fails (no silent regex fallback masking failures).
- **Zero AI Code Execution:** The AI model never writes or executes JavaScript/Python strategy logic. It only outputs structured field proposals matching the Unified Strategy Format.
- **Ambiguity Guard (Never Guess):** Vague terms (e.g., *"strong candle"*, *"near VWAP"*, *"high volume"*, *"good trend"*, *"tight stop"*) trigger targeted clarifying questions with concrete numeric choices instead of invented defaults.
- **Unsupported Capabilities List:** Any requested concept outside the engine's supported fields (e.g., *"check order book imbalance"*, *"trade positive news"*) is surfaced verbatim in an "Engine Cannot Do Yet" section.
- **Review & Confirm Workflow:**
  1. Shows a clear **Before / After** field diff table.
  2. Shows a **plain-English readback** of the exact resulting strategy rules (including Exit Mode: target vs EOD flatten).
  3. Runs the **Safety Validator** on the proposed spec (flags conflicts or missing stop-loss before applying).
  4. Applies changes **only** when you click **Confirm & Create Version**.

**Stage 3 Verification:** Test translation flow on clear multi-rule prompts, vague prompts (*"strong candle"*, *"near VWAP"*), conflicting prompts, no-stop prompts, and unsupported capability requests, verifying zero automatic mutation before confirmation and zero silent guessing. **Wait for `"continue"`.**

---

## Stage 4 — Versioning, Side-by-Side Comparison, Undo, DSR Variant Logging & Full Test Suite

- **Immutable Versioning:** Every confirmed form edit or plain-English edit creates a new immutable version recording: parent version ID, structured strategy spec, original plain-English prompt text (if applicable), plain-English readback, changelog, `"no stop"` confirmation flag (if applicable), and deterministic checksum.
- **Side-by-Side Compare:** Upgrade the Version Diff view to show both **structured field-by-field differences** (highlighting Setup, Entry, Management/Exit Mode, Risk, Costs, and prompt provenance) and legacy code diff for code-only versions.
- **One-Click Undo:** Restores a prior version safely by creating/activating its state without deleting history — keeping the audit trail and DSR variant count honest (never erasing tested variants).
- **DSR Variant Log Integration:** Every tested version (including versions created via plain-English edits and presets) is recorded with its version ID and canonical spec/parameter signature so DSR counts every tested IS variant across runs and experiments without double-counting exact reruns and without erasing undone/rejected versions.
- **Comprehensive Test Suite:**
  1. Hand-made bar tests for **every new preset** verifying exact entry/exit timestamps, prices, trade count, and exit mode (`target_only`, `eod_flatten_only`, `target_or_eod`).
  2. Optional engine rule tests: trailing stop, partial exit at R, breakeven move at R, weekday filter, time window cutoff, consecutive-loss lockout, and scaling guardrails.
  3. Translation contract & safety tests: exact field patch parsing, vague-term clarification enforcement (*"strong candle"*, *"near VWAP"*), unsupported feature listing, conflict rejection, mandatory stop / `"no stop"` confirmation gate, and no-mutation-before-confirm.
  4. **No look-ahead invariance test** across every new preset (truncating future bars cannot alter past signals/trades).
  5. **Sealed holdout enforcement check** for unified strategies on futures, CFDs, and equities.
  6. **DSR variant accounting test** verifying tested plain-English versions count toward `N` and exact reruns deduplicate.
  7. All **121 existing golden tests** pass with zero modified expected values.

**Stage 4 Verification:** Full test run, compilation, lint check, and live browser smoke check of the preset browser, Exit Mode toggle, plain-English review/confirm flow, version compare, and undo.

---

## Stage Summary & Approval Gate

| Stage | Scope | Gate |
|---|---|---|
| **Stage 1** | Unified Strategy Format, Exit Mode (`target` / `EOD flatten` / `both`), Safety Validator, optional deterministic engine hooks, honest limits list | Wait for `"continue"` |
| **Stage 2** | 8 missing presets (no duplicates of existing ORB / VWAP Mean Reversion / legacy EMA crossover / equity RSI), disclosures & failure regimes | Wait for `"continue"` |
| **Stage 3** | Server-side `gemini-helium` plain-English translator, clarify vague rules, unsupported list, readback, before/after diff, confirm-to-apply | Wait for `"continue"` |
| **Stage 4** | Immutable versions with prompt history, side-by-side compare, undo, DSR variant log wiring, full golden & no-look-ahead test suite | Final verification |
