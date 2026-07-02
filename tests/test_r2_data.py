"""R2 dataset shape: three tiers ≥10 each, one paraphrase set ≥10, no duplicates, real sentences."""
from app import r2_data


def _flat(pairs):
    return [t for p in pairs for t in p]


def test_tier_sizes():
    assert len(r2_data.TRUE_PAIRS) >= 10
    assert len(r2_data.RANDOM_NEGATIVES) >= 10
    assert len(r2_data.HARD_NEGATIVES) >= 10
    assert len(r2_data.PARAPHRASES) >= 10


def test_no_duplicates_and_nonempty():
    texts = _flat(r2_data.TRUE_PAIRS) + _flat(r2_data.RANDOM_NEGATIVES) \
        + _flat(r2_data.HARD_NEGATIVES) + list(r2_data.PARAPHRASES)
    assert all(len(t.split()) >= 6 for t in texts), "items must be real sentences, not titles"
    assert len(set(texts)) == len(texts)
