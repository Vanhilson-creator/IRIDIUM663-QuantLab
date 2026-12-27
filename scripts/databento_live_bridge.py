#!/usr/bin/env python3
"""
Read-only Databento Live streaming helper for IRIDIUM663 Quant Lab (Paper Desk ONLY).

Security notes:
  - Reads DATABENTO_API_KEY exclusively from server environment variables.
  - Never accepts API keys via CLI arguments or logs/prints credentials.
  - Market data subscription ONLY — zero order placement functionality exists.

Output format: strict newline-delimited JSON (NDJSON) on stdout.
"""
import json
import os
import sys
from datetime import datetime, timezone


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload) + "\n")
    sys.stdout.flush()


def redact(text: str, secret: str) -> str:
    if secret:
        return text.replace(secret, "[REDACTED]")
    return text


def main() -> None:
    api_key = os.environ.get("DATABENTO_API_KEY", "").strip()
    if not api_key:
        emit({
            "type": "error",
            "code": "KEY_MISSING",
            "message": "DATABENTO_API_KEY is not set in the server .env file.",
        })
        sys.exit(1)

    if len(sys.argv) < 2:
        emit({"type": "error", "code": "BAD_REQUEST", "message": "Missing JSON config argument."})
        sys.exit(1)

    try:
        cfg = json.loads(sys.argv[1])
    except Exception as exc:
        emit({"type": "error", "code": "BAD_REQUEST", "message": f"Invalid JSON config: {exc}"})
        sys.exit(1)

    symbol = str(cfg.get("symbol", "")).strip()
    dataset = str(cfg.get("dataset", "GLBX.MDP3")).strip()
    schema = str(cfg.get("schema", "ohlcv-1m")).strip()
    start_iso = cfg.get("start")
    stype_in = "continuous" if "." in symbol else "raw_symbol"

    if not symbol:
        emit({"type": "error", "code": "BAD_REQUEST", "message": "Missing symbol parameter."})
        sys.exit(1)

    try:
        import databento as db  # type: ignore
    except ImportError:
        emit({
            "type": "error",
            "code": "PACKAGE_MISSING",
            "message": "Databento Python package is not installed. Run: pip install databento",
        })
        sys.exit(1)

    try:
        client = db.Live(key=api_key)
        sub_kwargs = {
            "dataset": dataset,
            "schema": schema,
            "stype_in": stype_in,
            "symbols": [symbol],
        }
        if start_iso:
            sub_kwargs["start"] = start_iso

        client.subscribe(**sub_kwargs)
        emit({"type": "status", "state": "connected", "symbol": symbol, "dataset": dataset})

        symbol_map = {}
        for rec in client:
            # Capture Databento SymbolMappingMsg so continuous feeds emit exact active raw contract.
            if hasattr(rec, "instrument_id") and hasattr(rec, "stype_out_symbol"):
                try:
                    symbol_map[int(rec.instrument_id)] = str(rec.stype_out_symbol)
                except Exception:
                    pass
                continue

            if not (hasattr(rec, "open") and hasattr(rec, "high") and hasattr(rec, "low") and hasattr(rec, "close")):
                continue

            ts_ns = getattr(rec, "ts_event", None)
            if ts_ns is None:
                continue
            ts_sec = float(ts_ns) / 1e9
            ts_iso = datetime.fromtimestamp(ts_sec, tz=timezone.utc).isoformat().replace("+00:00", "Z")

            inst_id = int(getattr(rec, "instrument_id", -1))
            contract_code = symbol_map.get(inst_id, symbol)

            # Databento OHLCV live records use 1e-9 fixed-point integers.
            emit({
                "type": "bar",
                "symbol": symbol,
                "contractCode": contract_code,
                "timestampUtc": ts_iso,
                "open": round(float(rec.open) / 1e9, 6),
                "high": round(float(rec.high) / 1e9, 6),
                "low": round(float(rec.low) / 1e9, 6),
                "close": round(float(rec.close) / 1e9, 6),
                "volume": int(getattr(rec, "volume", 0) or 0),
                "isClosedBar": True,
                "source": "backfill" if start_iso else "stream",
            })
    except KeyboardInterrupt:
        emit({"type": "status", "state": "disconnected"})
    except Exception as exc:
        emit({
            "type": "error",
            "code": "STREAM_ERROR",
            "message": redact(str(exc), api_key),
        })
        sys.exit(1)


if __name__ == "__main__":
    main()
