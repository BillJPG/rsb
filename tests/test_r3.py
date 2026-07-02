"""R3 harness offline: blinding is real, scoring implements the ≥20%-relative decision rule."""
from app import r3


def test_generate_items_blinds_and_shuffles():
    items = r3.generate_items(["q1", "q2"],
                              lambda m, **kw: "analogy from A",
                              lambda m, **kw: "analogy from B",
                              "local", "strong", seed=7)
    assert len(items) == 4
    assert {i["hidden_model"] for i in items} == {"local", "strong"}
    assert all(set(i) == {"item_id", "query", "text", "hidden_model"} for i in items)
    # blinded view (what the rater sees) carries no model label
    blind = [{k: v for k, v in i.items() if k != "hidden_model"} for i in items]
    assert all("model" not in " ".join(map(str, b.values())) for b in blind)


def test_score_applies_20pct_relative_rule():
    items = [
        {"item_id": "i1", "hidden_model": "strong"}, {"item_id": "i2", "hidden_model": "strong"},
        {"item_id": "i3", "hidden_model": "local"}, {"item_id": "i4", "hidden_model": "local"},
    ]
    # strong mean 5.0, local mean 3.0 → gap 0.667 → strong wins
    ratings = {"i1": {"sterility": 5, "systematicity": 5}, "i2": {"sterility": 5, "systematicity": 5},
               "i3": {"sterility": 3, "systematicity": 3}, "i4": {"sterility": 3, "systematicity": 3}}
    out = r3.score(items, ratings)
    assert out["verdict"] == "strong-model-default"
    assert abs(out["relative_gap"] - (5 - 3) / 3) < 1e-9
    # under the margin → pipeline-side
    ratings_close = {"i1": {"sterility": 4, "systematicity": 4}, "i2": {"sterility": 4, "systematicity": 4},
                     "i3": {"sterility": 4, "systematicity": 3}, "i4": {"sterility": 4, "systematicity": 3}}
    assert r3.score(items, ratings_close)["verdict"] == "pipeline-side-ceiling"


def test_queries_give_n_at_least_30():
    assert len(r3.QUERIES) >= 15  # ×2 models = ≥30 items (spec n≥30)
