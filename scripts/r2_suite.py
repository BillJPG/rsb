"""R2 CI gate: run the three-tier extractor validation against a REAL model, write a JSON report.

Usage: .venv/bin/python scripts/r2_suite.py [--provider ollama] [--model qwen3.5:27b]
(defaults come from Settings.extract_provider/extract_model, app/config.py)
Exit 0 = all thresholds met; exit 1 = red (blocks merges to B3 routing / B8 push per spec).
"""
import argparse
import functools
import json
import pathlib
import sys
from datetime import datetime, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from app import llm, r2  # noqa: E402
from app.config import settings  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--provider", default=settings.extract_provider)
    ap.add_argument("--model", default=settings.extract_model)
    args = ap.parse_args()

    complete = functools.partial(llm.complete, provider=args.provider, model=args.model)
    try:  # warmup: a cold model's multi-minute load must not eat the first real item
        complete([{"role": "user", "content": "ok"}], temperature=0.0)
    except Exception as e:
        print(f"WARNING: warmup call failed ({e}); proceeding — per-item errors are recorded, not fatal")
    report = r2.run_suite(complete)
    report["provider"], report["model"] = args.provider, args.model
    report["ts"] = datetime.now(timezone.utc).isoformat()

    out = pathlib.Path(__file__).resolve().parents[1] / "reports" / "r2_report.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + "\n")

    th = report["thresholds"]
    print(f"model={args.provider}:{args.model} schema_lib_version={report['schema_lib_version']}")
    print(f"tier1 pass_rate        {report['tier1']['pass_rate']:.2f}  (min {th['tier1_min']})")
    print(f"tier2 false_match_rate {report['tier2']['false_match_rate']:.2f}  (max {th['tier2_max']})")
    print(f"tier3 false_match_rate {report['tier3']['false_match_rate']:.2f}  (max {th['tier3_max']})")
    print(f"paraphrase agreement   {report['paraphrase']['tag_agreement']:.2f}  (min {th['paraphrase_min']})"
          f"  majority={report['paraphrase']['majority_tag']}")
    print(f"PASSED={report['passed']}  report={out}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
