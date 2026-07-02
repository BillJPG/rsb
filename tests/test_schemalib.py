"""B2: closed predicate vocabulary + schema library + gap logging (never force-fit, always log)."""
from app import db, schemalib


def _fresh():
    c = db.connect(":memory:")
    db.init_db(c)
    return c


def test_vocabulary_is_the_spec_closed_set():
    assert set(schemalib.PREDICATES) == {
        "CAUSES", "PREVENTS", "AMPLIFIES", "DAMPENS", "DELAYS", "DEPLETES", "REPLENISHES",
        "COMPETES_FOR", "DIFFUSES_THROUGH", "THRESHOLD_TRIGGERS", "OSCILLATES_WITH",
        "LOCKS_IN", "CASCADES_TO", "SELECTS_FOR", "OTHER_RELATION",
    }
    assert set(schemalib.SCHEMAS) == {
        "oscillation", "cascade", "equilibrium", "resource-competition", "tipping-point",
        "arms-race", "tragedy-of-commons", "bottleneck", "diffusion", "gamblers-ruin",
        "lock-in", "bullwhip",
    }
    assert schemalib.SCHEMA_LIB_VERSION == "1"


def test_normalize_relation_maps_synonyms_and_flags_unknown():
    assert schemalib.normalize_relation("causes") == "CAUSES"
    assert schemalib.normalize_relation(" Leads To ") == "CAUSES"
    assert schemalib.normalize_relation("amplifies") == "AMPLIFIES"
    assert schemalib.normalize_relation("reinforces") == "AMPLIFIES"
    assert schemalib.normalize_relation("depletes") == "DEPLETES"
    assert schemalib.normalize_relation("drains") == "DEPLETES"
    assert schemalib.normalize_relation("threshold_triggers") == "THRESHOLD_TRIGGERS"
    assert schemalib.normalize_relation("tips into") == "THRESHOLD_TRIGGERS"
    assert schemalib.normalize_relation("frobnicates") == "OTHER_RELATION"
    assert schemalib.normalize_relation("") == "OTHER_RELATION"


def test_normalize_schema_tag_aliases_and_other():
    assert schemalib.normalize_schema_tag("Tipping Point") == "tipping-point"
    assert schemalib.normalize_schema_tag("tragedy of the commons") == "tragedy-of-commons"
    assert schemalib.normalize_schema_tag("gambler's ruin") == "gamblers-ruin"
    assert schemalib.normalize_schema_tag("delayed-feedback-overshoot") == "bullwhip"
    assert schemalib.normalize_schema_tag("weird-new-structure") == "other"


def test_gap_log_and_report():
    c = _fresh()
    schemalib.log_gap(c, "schema", "weird-new-structure", context="q1")
    schemalib.log_gap(c, "schema", "weird-new-structure", context="q2")
    schemalib.log_gap(c, "relation", "frobnicates", context="q1")
    rows = schemalib.gap_report(c)
    assert rows[0]["raw"] == "weird-new-structure" and rows[0]["n"] == 2
    assert {r["kind"] for r in rows} == {"schema", "relation"}
    # version stamped on every row
    v = c.execute("SELECT DISTINCT schema_lib_version FROM schema_gap_log").fetchall()
    assert [r[0] for r in v] == [schemalib.SCHEMA_LIB_VERSION]
    schemalib.log_gap(None, "schema", "x")  # conn-less: no-op, no crash
