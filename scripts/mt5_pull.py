#!/usr/bin/env python3
"""
Local MetaTrader 5 terminal read-only data bridge for IRIDIUM663 Quant Lab.

Invocation:
  python scripts/mt5_pull.py '{"command":"list_symbols","filter":"XAU"}'

Security notes:
  - Connects ONLY to the already-running, logged-in local MT5 terminal.
  - Never accepts, stores, or logs MT5 passwords or credentials.
  - All input arrives as a single JSON argv parameter; output is strict JSON on stdout.
"""
import json
import sys
from datetime import datetime, timedelta, timezone


def emit(payload: dict, exit_code: int = 0) -> None:
    sys.stdout.write(json.dumps(payload))
    sys.stdout.flush()
    sys.exit(exit_code)


def fail(code: str, message: str) -> None:
    emit({"ok": False, "error": {"code": code, "message": message}}, 1)


def parse_iso_utc(raw: str) -> datetime:
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def main() -> None:
    if len(sys.argv) < 2:
        fail("BAD_REQUEST", "Missing JSON command argument.")

    try:
        req = json.loads(sys.argv[1])
    except Exception as exc:
        fail("BAD_REQUEST", f"Invalid JSON argument: {exc}")

    if not isinstance(req, dict):
        fail("BAD_REQUEST", "Command payload must be a JSON object.")

    command = str(req.get("command", "")).strip()

    try:
        import MetaTrader5 as mt5  # type: ignore
    except ImportError:
        fail(
            "PACKAGE_MISSING",
            "MetaTrader5 Python package is not installed. Run: pip install MetaTrader5",
        )

    tf_map = {
        "M5": (mt5.TIMEFRAME_M5, 14),
        "M15": (mt5.TIMEFRAME_M15, 30),
        "M30": (mt5.TIMEFRAME_M30, 60),
        "H1": (mt5.TIMEFRAME_H1, 120),
        "H4": (mt5.TIMEFRAME_H4, 365),
        "D1": (mt5.TIMEFRAME_D1, 1825),
    }

    if not mt5.initialize():
        err = mt5.last_error()
        fail(
            "TERMINAL_NOT_RUNNING",
            f"Could not connect to a running MetaTrader 5 terminal (mt5.last_error={err}). Ensure MT5 is open and logged in.",
        )

    try:
        if command == "list_symbols":
            name_filter = str(req.get("filter") or "").strip().lower()
            raw_symbols = mt5.symbols_get()
            if raw_symbols is None:
                fail("NO_DATA", f"symbols_get() returned None (mt5.last_error={mt5.last_error()}).")
            items = []
            for s in raw_symbols:
                if name_filter and name_filter not in s.name.lower() and name_filter not in (s.description or "").lower():
                    continue
                items.append(
                    {
                        "name": s.name,
                        "description": s.description or "",
                        "path": s.path or "",
                        "visible": bool(s.visible),
                        "point": float(s.point),
                        "digits": int(s.digits),
                    }
                )
            emit({"ok": True, "symbols": items})

        elif command == "symbol_info":
            symbol = str(req.get("symbol") or "").strip()
            if not symbol:
                fail("BAD_REQUEST", "Missing symbol parameter.")
            mt5.symbol_select(symbol, True)
            info = mt5.symbol_info(symbol)
            if info is None:
                fail("SYMBOL_NOT_FOUND", f"Symbol '{symbol}' was not found in the running MT5 terminal.")
            emit(
                {
                    "ok": True,
                    "symbol": info.name,
                    "point": float(info.point),
                    "digits": int(info.digits),
                    "trade_contract_size": float(info.trade_contract_size),
                    "volume_min": float(info.volume_min),
                    "volume_max": float(info.volume_max),
                    "volume_step": float(info.volume_step),
                    "swap_long": float(info.swap_long),
                    "swap_short": float(info.swap_short),
                    "swap_mode": int(info.swap_mode),
                    "currency_base": str(info.currency_base or ""),
                    "currency_profit": str(info.currency_profit or ""),
                }
            )

        elif command == "pull_bars":
            symbol = str(req.get("symbol") or "").strip()
            timeframe = str(req.get("timeframe") or "").strip().upper()
            date_from_raw = str(req.get("date_from_utc") or "").strip()
            date_to_raw = str(req.get("date_to_utc") or "").strip()

            if not symbol:
                fail("BAD_REQUEST", "Missing symbol parameter.")
            if timeframe not in tf_map:
                fail("BAD_REQUEST", f"Unsupported timeframe '{timeframe}'. Use one of: M5, M15, M30, H1, H4, D1.")

            if not mt5.symbol_select(symbol, True):
                fail("SYMBOL_NOT_FOUND", f"Could not select symbol '{symbol}' in MT5 Market Watch.")

            info = mt5.symbol_info(symbol)
            if info is None:
                fail("SYMBOL_NOT_FOUND", f"Symbol '{symbol}' was not found in the running MT5 terminal.")

            try:
                dt_from = parse_iso_utc(date_from_raw)
                dt_to = parse_iso_utc(date_to_raw)
            except Exception as exc:
                fail("BAD_REQUEST", f"Invalid UTC date range: {exc}")

            if dt_to <= dt_from:
                fail("BAD_REQUEST", "date_to_utc must be later than date_from_utc.")

            mt5_tf, chunk_days = tf_map[timeframe]
            by_time = {}
            chunk_count = 0
            cursor = dt_from
            while cursor < dt_to:
                chunk_end = min(cursor + timedelta(days=chunk_days), dt_to)
                rates = mt5.copy_rates_range(symbol, mt5_tf, cursor, chunk_end)
                chunk_count += 1
                if rates is not None and len(rates) > 0:
                    for r in rates:
                        epoch_s = int(r["time"])
                        by_time[epoch_s] = {
                            "time": epoch_s,
                            "open": float(r["open"]),
                            "high": float(r["high"]),
                            "low": float(r["low"]),
                            "close": float(r["close"]),
                            "tick_volume": int(r["tick_volume"]),
                            "spread": int(r["spread"]),
                        }
                cursor = chunk_end

            if not by_time:
                fail(
                    "NO_DATA",
                    f"No bars returned for {symbol} ({timeframe}) between {dt_from.isoformat()} and {dt_to.isoformat()}.",
                )

            term_info = mt5.terminal_info()
            max_bars = int(term_info.maxbars) if term_info is not None and hasattr(term_info, "maxbars") else None
            ordered_bars = [by_time[k] for k in sorted(by_time.keys())]
            emit(
                {
                    "ok": True,
                    "symbol": info.name,
                    "timeframe": timeframe,
                    "point": float(info.point),
                    "digits": int(info.digits),
                    "chunks": chunk_count,
                    "terminal_max_bars": max_bars,
                    "bars": ordered_bars,
                }
            )

        else:
            fail("BAD_REQUEST", f"Unknown command '{command}'. Use list_symbols, pull_bars, or symbol_info.")
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
