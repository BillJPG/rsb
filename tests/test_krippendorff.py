from app import r1


def test_perfect_agreement_is_one():
    units = [[4, 4, 4], [2, 2], [5, 5, 5]]
    assert r1.krippendorff_alpha(units) == 1.0


def test_units_below_two_ratings_ignored():
    # the [3] unit has one rating -> excluded; the rest are perfect -> 1.0
    assert r1.krippendorff_alpha([[4, 4], [3], [1, 1]]) == 1.0


def test_disagreement_lowers_alpha_monotonically():
    tight = r1.krippendorff_alpha([[3, 3, 4], [2, 2, 2], [5, 5, 4]])
    loose = r1.krippendorff_alpha([[1, 5, 3], [5, 1, 3], [1, 5, 3]])
    assert tight > loose
    assert loose < 0.5  # near/below chance for maximal spread


def test_degenerate_returns_one():
    assert r1.krippendorff_alpha([]) == 1.0          # nothing pairable
    assert r1.krippendorff_alpha([[4]]) == 1.0        # only singletons
    assert r1.krippendorff_alpha([[3, 3], [3, 3]]) == 1.0  # zero total variance
