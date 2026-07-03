"""Structural distance over the closed vocabulary — 'far' must mean relation-near, never text cosine."""
from app import structure

_RUTHERFORD = [  # small thing orbits big thing, attraction balances motion
    {"relation": "CAUSES", "args": ["central attraction", "orbit"]},
    {"relation": "DAMPENS", "args": ["orbital motion", "collapse"]},
    {"relation": "OSCILLATES_WITH", "args": ["orbiting body", "center"]},
]
_SOLAR = [
    {"relation": "CAUSES", "args": ["gravity", "orbit"]},
    {"relation": "DAMPENS", "args": ["angular momentum", "infall"]},
    {"relation": "OSCILLATES_WITH", "args": ["planet", "sun"]},
]
_COMMONS = [
    {"relation": "DEPLETES", "args": ["individual use", "shared resource"]},
    {"relation": "AMPLIFIES", "args": ["others' use", "own incentive to use"]},
    {"relation": "THRESHOLD_TRIGGERS", "args": ["depletion", "collapse"]},
]


def test_same_skeleton_is_near_zero_distance():
    va, vb = structure.skeleton_vector(_RUTHERFORD), structure.skeleton_vector(_SOLAR)
    assert structure.distance(va, vb) < 0.05  # identical relation chains → same structure


def test_different_skeletons_are_far():
    va, vc = structure.skeleton_vector(_RUTHERFORD), structure.skeleton_vector(_COMMONS)
    assert structure.distance(va, vc) > structure.SAME_BAND


def test_other_relation_contributes_nothing():
    v = structure.skeleton_vector([{"relation": "OTHER_RELATION", "args": ["x", "y"]}])
    assert v == {}
    assert structure.distance(v, structure.skeleton_vector(_SOLAR)) == 1.0
    assert structure.distance({}, {}) == 1.0


def test_bigrams_separate_same_bag_different_order():
    a = structure.skeleton_vector([{"relation": "CAUSES", "args": []}, {"relation": "DAMPENS", "args": []}])
    b = structure.skeleton_vector([{"relation": "DAMPENS", "args": []}, {"relation": "CAUSES", "args": []}])
    assert 0.0 < structure.distance(a, b) < 1.0  # shared unigrams, different chain order


def _e(tag, skel):
    return {"schema_tag": tag, "skeleton": skel}


def test_same_structure_hybrid_rules():
    # tag anchor now requires skeleton confirmation (TAG_CONFIRM_BAND): same tag + disjoint
    # skeleton is a label collision, not shared structure — the tier3 hole this closes
    assert not structure.same_structure(_e("oscillation", _RUTHERFORD), _e("oscillation", _COMMONS))
    assert structure.same_structure(_e("oscillation", _RUTHERFORD), _e("oscillation", _SOLAR))    # tag + skeleton confirm
    assert structure.same_structure(_e("oscillation", _RUTHERFORD), _e("equilibrium", _SOLAR))    # distance rescue
    assert not structure.same_structure(_e("other", _RUTHERFORD), _e("other", _SOLAR))            # other never matches by tag
    assert not structure.same_structure(_e("oscillation", _RUTHERFORD), _e("tragedy-of-commons", _COMMONS))


def test_tag_anchor_band_is_looser_than_rescue_band():
    # fixture pair engineered to sit BETWEEN the bands (shared CAUSES, divergent second relation →
    # distance 2/3): matches with a shared tag (confirm band 0.70), not without one (rescue 0.35)
    a = [{"relation": "CAUSES", "args": []}, {"relation": "AMPLIFIES", "args": []}]
    b = [{"relation": "CAUSES", "args": []}, {"relation": "DAMPENS", "args": []}]
    d = structure.distance(structure.skeleton_vector(a), structure.skeleton_vector(b))
    assert structure.SAME_BAND < d <= structure.TAG_CONFIRM_BAND
    assert structure.same_structure(_e("cascade", a), _e("cascade", b))
    assert not structure.same_structure(_e("cascade", a), _e("diffusion", b))


def test_unknown_middle_breaks_adjacency_and_raw_relations_are_ignored():
    with_gap = structure.skeleton_vector([
        {"relation": "CAUSES", "args": []},
        {"relation": "OTHER_RELATION", "args": []},
        {"relation": "DAMPENS", "args": []},
    ])
    assert "CAUSES>DAMPENS" not in with_gap            # a gap does not manufacture adjacency
    assert with_gap == {"CAUSES": 1.0, "DAMPENS": 1.0}
    raw = structure.skeleton_vector([{"relation": "causes stuff", "args": []}])
    assert raw == {}                                    # un-normalized strings never become features
