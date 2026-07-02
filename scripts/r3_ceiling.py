"""R3 model-ceiling harness: generate blinded analogy items from two models; score human ratings.

  generate: .venv/bin/python scripts/r3_ceiling.py generate \
                [--model-a ollama:qwen3.5:9b] [--model-b ollama:qwen3.5:27b]
            -> reports/r3_items.json (blinded), reports/r3_key.json (model key — do not open
               before rating), reports/r3_rating_sheet.md (fill sterility/systematicity 1-5),
               reports/r3_ratings_skeleton.json (copy to r3_ratings.json and fill the nulls)
  score:    .venv/bin/python scripts/r3_ceiling.py score --ratings reports/r3_ratings.json \
                --strong ollama:qwen3.5:27b
            ratings file: {"<item_id>": {"sterility": 1-5, "systematicity": 1-5}, ...}
            --strong names which label is the STRONG model (the verdict rule is direction-aware).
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


def _write_blinded(blind: list[dict]) -> None:
    """Write every rater-visible artifact from blinded items (the key file is NOT touched here)."""
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "r3_items.json").write_text(json.dumps(blind, indent=2))
    (REPORTS / "r3_ratings_skeleton.json").write_text(json.dumps(
        {it["item_id"]: {"sterility": None, "systematicity": None} for it in blind}, indent=2))
    lines = ["# R3 blinded rating sheet", "",
             "Score each analogy 1-5 on BOTH scales (5 = vivid & structurally mapped, 1 = sterile/surface).",
             "Copy reports/r3_ratings_skeleton.json to reports/r3_ratings.json and fill in the nulls.",
             "",
             "Caveat: do NOT use sectioning/labeling style (e.g. 'Analogy:', 'Mapping:') as a rating "
             "shortcut — rate the analogy's content only.", ""]
    for i, it in enumerate(blind, 1):
        lines += [f"## {i}/{len(blind)} — {it['item_id']}", f"**Q:** {it['query']}", "", it["text"], "",
                  "sterility: ☐1 ☐2 ☐3 ☐4 ☐5   systematicity: ☐1 ☐2 ☐3 ☐4 ☐5", ""]
    (REPORTS / "r3_rating_sheet.md").write_text("\n".join(lines))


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
    (REPORTS / "r3_key.json").write_text(json.dumps(
        {it["item_id"]: it["hidden_model"] for it in items}, indent=2))
    blind = [{k: v for k, v in it.items() if k != "hidden_model"} for it in items]
    _write_blinded(blind)
    print(f"generated {len(items)} blinded items -> {REPORTS}/r3_items.json + r3_rating_sheet.md")
    return 0


def score(args) -> int:
    key = json.loads((REPORTS / "r3_key.json").read_text())
    items = [{"item_id": iid, "hidden_model": m} for iid, m in key.items()]
    ratings = json.loads(pathlib.Path(args.ratings).read_text())
    out = r3.score(items, ratings, args.strong)
    if args.strong not in out["scores"]:  # a typo'd label else silently forces pipeline-side-ceiling
        sys.exit(f"--strong label {args.strong!r} not among rated models {sorted(out['scores'])}")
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
    s.add_argument("--strong", required=True,
                   help="label of the STRONG model as written in r3_key.json (e.g. ollama:qwen3.5:27b)")
    args = ap.parse_args()
    return generate(args) if args.cmd == "generate" else score(args)


if __name__ == "__main__":
    raise SystemExit(main())
