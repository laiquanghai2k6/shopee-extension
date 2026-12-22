"""Evaluate Locust CSV exports offline. No network access is performed."""

import argparse
import csv
import json
import math
import sys
from dataclasses import asdict, dataclass
from pathlib import Path


@dataclass
class Metrics:
    fail_rate_pct: float
    p95_ms: float
    p99_ms: float


def number(value, field):
    try:
        result = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid or missing {field}: {value!r}") from exc
    if not math.isfinite(result) or result < 0:
        raise ValueError(f"Invalid {field}: {value!r}")
    return result


def rows(path, required):
    with Path(path).open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if not reader.fieldnames:
            raise ValueError(f"{path}: empty CSV")
        reader.fieldnames = [name.strip() for name in reader.fieldnames]
        missing = set(required) - set(reader.fieldnames)
        if missing:
            raise ValueError(f"{path}: missing columns {', '.join(sorted(missing))}")
        for row in reader:
            yield row


def aggregate(row):
    return (row.get("Name") or "").strip().casefold() == "aggregated"


def evaluate(stats_path, history_path, limits):
    summary_rows = [
        row for row in rows(stats_path, ["Name", "Request Count", "Failure Count", "95%", "99%"])
        if aggregate(row)
    ]
    if len(summary_rows) != 1:
        raise ValueError("Stats CSV must contain exactly one Aggregated row")
    row = summary_rows[0]
    requests = number(row["Request Count"], "Request Count")
    failures = number(row["Failure Count"], "Failure Count")
    if not requests or failures > requests:
        raise ValueError("Stats CSV has no requests or an invalid failure count")
    summary = Metrics(100 * failures / requests, number(row["95%"], "95%"), number(row["99%"], "99%"))

    history = []
    for row in rows(history_path, ["Timestamp", "Name", "Requests/s", "Failures/s", "95%", "99%"]):
        if not aggregate(row):
            continue
        rate = number(row["Requests/s"], "Requests/s")
        failed_rate = number(row["Failures/s"], "Failures/s")
        if failed_rate > rate:
            raise ValueError("History has a failure rate greater than request rate")
        if not rate:
            continue
        timestamp = number(row["Timestamp"], "Timestamp")
        metrics = Metrics(100 * failed_rate / rate, number(row["95%"], "95%"), number(row["99%"], "99%"))
        history.append((timestamp, metrics))
    if not history:
        raise ValueError("History CSV has no active Aggregated samples")

    history.sort(key=lambda item: item[0])
    peak = Metrics(**{
        field: max(getattr(metric, field) for _, metric in history)
        for field in asdict(summary)
    })
    checks = {
        field: max(getattr(summary, field), getattr(peak, field)) <= limit
        for field, limit in asdict(limits).items()
    }
    return {
        "verdict": "PASS" if all(checks.values()) else "FAIL",
        "requests": int(requests),
        "failures": int(failures),
        "history_samples": len(history),
        "limits": asdict(limits),
        "summary": asdict(summary),
        "history_peak": asdict(peak),
        "checks": checks,
    }


def markdown(report):
    lines = [
        "# Locust performance result", "",
        f"**Verdict: {report['verdict']}**", "",
        f"Requests: {report['requests']} · Failures: {report['failures']} · "
        f"Active history samples: {report['history_samples']}", "",
        "| Metric | Summary | History peak | Limit | Result |",
        "|---|---:|---:|---:|---|",
    ]
    for field, label in [("fail_rate_pct", "Fail rate (%)"), ("p95_ms", "p95 (ms)"), ("p99_ms", "p99 (ms)")]:
        lines.append(
            f"| {label} | {report['summary'][field]:.2f} | {report['history_peak'][field]:.2f} | "
            f"{report['limits'][field]:.2f} | {'PASS' if report['checks'][field] else 'FAIL'} |"
        )
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stats", required=True, help="Locust *_stats.csv")
    parser.add_argument("--history", required=True, help="Locust *_stats_history.csv")
    parser.add_argument("--fail-rate-pct", type=float, default=5.0)
    parser.add_argument("--p95-ms", type=float, default=2000.0)
    parser.add_argument("--p99-ms", type=float, default=4000.0)
    parser.add_argument("--output", help="Write Markdown instead of printing it")
    parser.add_argument("--json-output", help="Also write machine-readable JSON")
    args = parser.parse_args()
    try:
        limits = Metrics(number(args.fail_rate_pct, "fail-rate-pct"),
                         number(args.p95_ms, "p95-ms"), number(args.p99_ms, "p99-ms"))
        if limits.fail_rate_pct > 100 or min(limits.p95_ms, limits.p99_ms) <= 0:
            raise ValueError("Limits must be positive and fail rate must be at most 100%")
        report = evaluate(args.stats, args.history, limits)
        content = markdown(report)
        if args.output:
            Path(args.output).write_text(content, encoding="utf-8")
        else:
            print(content, end="")
        if args.json_output:
            Path(args.json_output).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        return 0 if report["verdict"] == "PASS" else 1
    except (OSError, ValueError, csv.Error) as exc:
        print(f"Cannot evaluate Locust results: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
