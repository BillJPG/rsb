"""R3 model-ceiling harness: generate blinded analogy items from two models; score human ratings.

  generate: .venv/bin/python scripts/r3_ceiling.py generate \
                [--model-a ollama:qwen3.5:9b] [--model-b ollama:qwen3.5:27b]
            -> reports/r3_items.json (blinded), reports/r3_key.json (model key — do not open
               before rating), reports/r3_rating_sheet.md (fill sterility/systematicity 1-5)
  score:    .venv/bin/python scripts/r3_ceiling.py score --ratings reports/r3_ratings.json
            ratings file: {"<item_id>": {"sterility": 1-5, "systematicity": 1-5}, ...}
"""
import argparse
import functools
import json
import pathlib
import sys
from datetime import datetime, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from app import llm, r3  # noqa: E402

REPORTS = pathlib.Path(__file__).resolve().parents[1] / "reports"


def _complete_for(spec: str):
    provider, model = spec.split(":", 1)
    return functools.partial(llm.complete, provider=provider, model=model)


def _warm(spec: str, complete) -> None:
    # Deviation from brief (noted in report): a COLD local model's first call can exceed
    # settings.llm_timeout (120s) and raise httpx.ReadTimeout mid-run. Warm it with a throwaway
    # call at a long explicit timeout first; log-and-surface on failure rather than aborting the
    # whole generation, since a warm-up failure here would otherwise just recur on item 1 anyway.
    try:
        complete([{"role": "user", "content": "ok"}], temperature=0.0, timeout=600)
    except Exception as e:  # noqa: BLE001
        print(f"warning: warm-up call for {spec} failed ({e!r}); continuing anyway")


def generate(args) -> int:
    complete_a = _complete_for(args.model_a)
    complete_b = _complete_for(args.model_b)
    print(f"warming {args.model_a} ...")
    _warm(args.model_a, complete_a)
    print(f"warming {args.model_b} ...")
    _warm(args.model_b, complete_b)

    items = r3.generate_items(r3.QUERIES, complete_a, complete_b,
                              args.model_a, args.model_b)
    REPORTS.mkdir(parents=True, exist_ok=True)
    blind = [{k: v for k, v in it.items() if k != "hidden_model"} for it in items]
    (REPORTS / "r3_items.json").write_text(json.dumps(blind, indent=2))
    (REPORTS / "r3_key.json").write_text(json.dumps(
        {it["item_id"]: it["hidden_model"] for it in items}, indent=2))
    lines = ["# R3 blinded rating sheet", "",
             "Score each analogy 1-5 on BOTH scales (5 = vivid & structurally mapped, 1 = sterile/surface).",
             "Fill reports/r3_ratings.json as {\"<item_id>\": {\"sterility\": n, \"systematicity\": n}}.", ""]
    for it in blind:
        lines += [f"## {it['item_id']}", f"**Q:** {it['query']}", "", it["text"], "",
                  "sterility: ☐1 ☐2 ☐3 ☐4 ☐5   systematicity: ☐1 ☐2 ☐3 ☐4 ☐5", ""]
    (REPORTS / "r3_rating_sheet.md").write_text("\n".join(lines))
    print(f"generated {len(items)} blinded items -> {REPORTS}/r3_items.json + r3_rating_sheet.md")
    return 0


def score(args) -> int:
    key = json.loads((REPORTS / "r3_key.json").read_text())
    items = [{"item_id": iid, "hidden_model": m} for iid, m in key.items()]
    ratings = json.loads(pathlib.Path(args.ratings).read_text())
    out = r3.score(items, ratings)
    out["ts"] = datetime.now(timezone.utc).isoformat()
    (REPORTS / "r3_verdict.json").write_text(json.dumps(out, indent=2))
    print(json.dumps(out, indent=2))
    print("\nRecord this verdict in OPEN_QUESTIONS.md (Resolved row) per spec R3.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("generate")
    g.add_argument("--model-a", default="ollama:qwen3.5:9b")
    g.add_argument("--model-b", default="ollama:qwen3.5:27b")
    s = sub.add_parser("score")
    s.add_argument("--ratings", required=True)
    args = ap.parse_args()
    return generate(args) if args.cmd == "generate" else score(args)


if __name__ == "__main__":
    raise SystemExit(main())
