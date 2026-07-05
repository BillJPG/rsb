import importlib.util
import json
import pathlib

_spec = importlib.util.spec_from_file_location(
    "r1_eval", pathlib.Path(__file__).resolve().parents[1] / "scripts" / "r1_eval.py")
r1_eval = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(r1_eval)


def test_build_sheet_lists_items_without_arm():
    items = [{"item_id": "a1", "query": "why q", "text": "some analogy",
              "hidden_arm": "bridge"}]
    sheet = r1_eval._build_sheet(items)
    assert "a1" in sheet and "why q" in sheet and "some analogy" in sheet
    assert "bridge" not in sheet  # arm hidden from raters


def test_split_blinds_items():
    items = [{"item_id": "a1", "query": "q", "text": "t", "hidden_arm": "plain"}]
    blinded, key = r1_eval._split(items)
    assert "hidden_arm" not in blinded[0]
    assert key["a1"] == "plain"
