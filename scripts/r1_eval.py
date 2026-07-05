"""R1 3-arm blinded eval harness (spec R1).

System bridge vs plain-LLM vs raw retrieval.

  generate: .venv/bin/python scripts/r1_eval.py generate [--model ollama:qwen3.5:9b]
            [--n 15] -> reports/r1_items.json (blinded, NO hidden_arm),
            reports/r1_key.json (item->arm; do not open before rating),
            reports/r1_rating_sheet.md (fill surprise/validity/usefulness 1-5),
            reports/r1_ratings_skeleton.json (copy to r1_ratings.json, fill).
  score:    .venv/bin/python scripts/r1_eval.py score --ratings
            reports/r1_ratings.json ratings:
            {"<item_id>": {"<rater>": {"surprise":1-5,"validity":1-5,
            "usefulness":1-5}}} -> prints scorecard + writes
            reports/r1_scorecard.json
"""
import argparse
import json
import pathlib
import sys
from datetime import datetime, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from app import db, pipeline, r1, r3  # noqa: E402
from app.config import settings  # noqa: E402

REPORTS = pathlib.Path(__file__).resolve().parents[1] / "reports"


def _split(items):
    """Blinded items (no hidden_arm) + the item_id->arm key."""
    key = {it["item_id"]: it["hidden_arm"] for it in items}
    blinded = [{k: v for k, v in it.items() if k != "hidden_arm"}
               for it in items]
    return blinded, key


def _build_sheet(items) -> str:
    """Build markdown rating sheet without arm labels."""
    lines = ["# R1 rating sheet — score each 1-5"
             " (surprise / validity / usefulness)", ""]
    for it in items:
        lines += [f"## {it['item_id']}", f"**Q:** {it['query']}", "",
                  it["text"], "", "- surprise: ", "- validity: ",
                  "- usefulness: ", ""]
    return "\n".join(lines)


def _run_score(items, ratings_path, key_path):
    """Score items with ratings, re-attaching hidden_arm from key."""
    ratings = json.loads(pathlib.Path(ratings_path).read_text())
    key = json.loads(pathlib.Path(key_path).read_text())
    for it in items:            # re-attach the hidden arm from the key
        it["hidden_arm"] = key.get(it["item_id"], "unknown")
    return r1.score(items, ratings)


def _generate(model: str, n: int, seed: int):
    """Generate R1 items across 3 arms, blinded for rating."""
    provider, mdl = model.split(":", 1)
    deps = pipeline.default_deps(provider, mdl)
    conn = db.connect(settings.db_path)
    queries = r3.QUERIES[:n]
    print(f"generating {len(queries)} queries x 3 arms on {model}"
          " (bridge arm is slow)...")
    items = r1.generate_items(queries, deps, conn, seed=seed)
    conn.close()
    blinded, key = _split(items)
    REPORTS.mkdir(exist_ok=True)
    meta = {"model": model,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "n_items": len(items)}
    (REPORTS / "r1_items.json").write_text(
        json.dumps({"meta": meta, "items": blinded}, indent=2))
    (REPORTS / "r1_key.json").write_text(json.dumps(key, indent=2))
    (REPORTS / "r1_rating_sheet.md").write_text(_build_sheet(blinded))
    skel = {it["item_id"]: {"rater1": {"surprise": None, "validity": None,
                                       "usefulness": None}}
            for it in blinded}
    (REPORTS / "r1_ratings_skeleton.json").write_text(
        json.dumps(skel, indent=2))
    print(f"wrote {len(items)} items to reports/r1_*.json"
          f" (model pinned: {model})")


def main():
    """Parse CLI args and run generate or score."""
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("generate")
    g.add_argument("--model",
                   default=f"{settings.default_provider}:"
                           f"{settings.default_model}")
    g.add_argument("--n", type=int, default=len(r3.QUERIES))
    g.add_argument("--seed", type=int, default=7)
    s = sub.add_parser("score")
    s.add_argument("--ratings", required=True)
    args = ap.parse_args()
    if args.cmd == "generate":
        _generate(args.model, args.n, args.seed)
    else:
        items = json.loads((REPORTS / "r1_items.json").read_text())["items"]
        out = _run_score(items, args.ratings, REPORTS / "r1_key.json")
        (REPORTS / "r1_scorecard.json").write_text(
            json.dumps(out, indent=2))
        print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
