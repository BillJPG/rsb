"""Live R2 gate (real model). Run: pytest -m r2 — excluded from the default offline suite."""
import functools

import pytest

from app import llm, r2
from app.config import settings


@pytest.mark.r2
def test_r2_suite_against_real_model():
    complete = functools.partial(llm.complete, provider=settings.extract_provider, model=settings.extract_model)
    rep = r2.run_suite(complete)
    detail = {k: rep[k] for k in ("tier1", "tier2", "tier3", "paraphrase")}
    assert rep["passed"], f"R2 gate red: { {k: {kk: vv for kk, vv in v.items() if kk != 'failures'} for k, v in detail.items()} }"
