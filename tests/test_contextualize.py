from app import contextualize


def test_looks_contextual_detects_back_references():
    for q in [
        "Where else might this same structure show up?",
        "What's a related question worth exploring next?",
        "How does that apply here?",
        "Tell me more about it",
    ]:
        assert contextualize.looks_contextual(q) is True


def test_looks_contextual_false_for_standalone():
    for q in [
        "What is the diathesis-stress model of depression?",
        "How do coral reefs bleach under thermal stress?",
        "Explain NSGA-II crowding distance",
    ]:
        assert contextualize.looks_contextual(q) is False
