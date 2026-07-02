"""R3 harness offline: blinding is real (labels AND format), scoring implements the
direction-aware ≥20%-relative decision rule and survives hand-typed rating files."""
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


def test_generate_items_deformats_markdown_tells():
    # a model's house style (bold headers, bullet mappings) must not deblind the rater
    md = ("**Structural Analogy:** X maps to Y.\n\n**Mapping:**\n"
          "*   **A** plays the role of **B**.\n1. first point\n# a heading\n- a bullet")
    items = r3.generate_items(["q"], lambda m, **kw: md, lambda m, **kw: "plain prose.",
                              "styled", "plain", seed=1)
    text = next(i["text"] for i in items if i["hidden_model"] == "styled")
    assert "**" not in text and "__" not in text
    assert "\n" not in text and "#" not in text
    assert "Structural Analogy: X maps to Y." in text
    assert "A plays the role of B." in text


def test_score_applies_20pct_relative_rule():
    items = [
        {"item_id": "i1", "hidden_model": "strong"}, {"item_id": "i2", "hidden_model": "strong"},
        {"item_id": "i3", "hidden_model": "local"}, {"item_id": "i4", "hidden_model": "local"},
    ]
    # strong mean 5.0, local mean 3.0 → gap 0.667 → strong wins
    ratings = {"i1": {"sterility": 5, "systematicity": 5}, "i2": {"sterility": 5, "systematicity": 5},
               "i3": {"sterility": 3, "systematicity": 3}, "i4": {"sterility": 3, "systematicity": 3}}
    out = r3.score(items, ratings, "strong")
    assert out["verdict"] == "strong-model-default"
    assert abs(out["relative_gap"] - (5 - 3) / 3) < 1e-9
    # under the margin → pipeline-side
    ratings_close = {"i1": {"sterility": 4, "systematicity": 4}, "i2": {"sterility": 4, "systematicity": 4},
                     "i3": {"sterility": 4, "systematicity": 3}, "i4": {"sterility": 4, "systematicity": 3}}
    assert r3.score(items, ratings_close, "strong")["verdict"] == "pipeline-side-ceiling"


def test_score_verdict_is_direction_aware():
    # local wins by >20% relative: gap is big but the STRONG model LOST → pipeline-side, not strong
    items = [
        {"item_id": "i1", "hidden_model": "strong"}, {"item_id": "i2", "hidden_model": "strong"},
        {"item_id": "i3", "hidden_model": "local"}, {"item_id": "i4", "hidden_model": "local"},
    ]
    ratings = {"i1": {"sterility": 3, "systematicity": 3}, "i2": {"sterility": 3, "systematicity": 3},
               "i3": {"sterility": 5, "systematicity": 5}, "i4": {"sterility": 5, "systematicity": 5}}
    out = r3.score(items, ratings, "strong")
    assert out["relative_gap"] >= 0.20
    assert out["winner"] == "local"
    assert out["verdict"] == "pipeline-side-ceiling"


def test_score_insufficient_ratings():
    items = [{"item_id": "i1", "hidden_model": "strong"}, {"item_id": "i2", "hidden_model": "local"}]
    out = r3.score(items, {"i1": {"sterility": 4, "systematicity": 4}}, "strong")
    assert out["verdict"] == "insufficient-ratings"
    assert out["n_rated"] == 1
    assert out["invalid"] == []


def test_score_survives_malformed_ratings():
    # hand-typed ratings: unfilled skeleton nulls, missing keys, non-numeric junk must not crash
    items = [
        {"item_id": "i1", "hidden_model": "strong"}, {"item_id": "i2", "hidden_model": "strong"},
        {"item_id": "i3", "hidden_model": "local"}, {"item_id": "i4", "hidden_model": "local"},
        {"item_id": "i5", "hidden_model": "local"},
    ]
    ratings = {"i1": {"sterility": 5, "systematicity": 5},
               "i2": {"sterility": None, "systematicity": None},  # skeleton left unfilled
               "i3": {"systematicity": 3},                        # missing key
               "i4": {"sterility": "high", "systematicity": 3},   # non-numeric
               "i5": {"sterility": 3, "systematicity": 3}}
    out = r3.score(items, ratings, "strong")
    assert sorted(out["invalid"]) == ["i2", "i3", "i4"]
    assert out["scores"] == {"strong": 5.0, "local": 3.0}
    assert out["n_rated"] == 2
    assert out["verdict"] == "strong-model-default"
