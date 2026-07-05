from app import db, pipeline
from app.config import settings

_MIXED = [
    {
        "source": "openalex",
        "work_id": "W1",
        "title": "Ac",
        "snippet": "a",
        "url": "u1",
        "domain": "econ",
        "year": 2020,
    },
    {
        "source": "web",
        "work_id": None,
        "title": "Web",
        "snippet": "w",
        "url": "u2",
        "domain": "web",
        "year": None,
    },
]

def _deps():
    return pipeline.Deps(
        retrieve=lambda q, k, conn: [dict(c) for c in _MIXED],
        complete=lambda messages, **kw: "A grounded claim [1].",
        extract=None, stream=None, thread_conn=lambda: None,
    )

def _run(focus_mode):
    c = db.connect(":memory:"); db.init_db(c)
    r = pipeline.run_turn(c, query="q", mode="john", provider="ollama", model="m",
                          deps=_deps(), focus_mode=focus_mode)
    c.close()
    return r

def test_academic_drops_web_sources():
    srcs = _run("academic")["citations"]
    assert all(cit["work_id"] for cit in srcs)  # only grounded works survive as citations

def test_web_mode_can_cite_web():
    # web mode: the single web candidate is numbered [1] and citable
    r = _run("web")
    assert any(cit.get("url") == "u2" for cit in r["citations"])
