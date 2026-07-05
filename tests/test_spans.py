from app import fetch


def test_spans_merges_paragraphs_up_to_max():
    text = "\n\n".join(["word " * 100, "word " * 100, "word " * 100])  # 3 paras x 100 words
    out = fetch.spans(text, max_words=250, min_words=40)
    assert len(out) == 2  # 100+100 merged, then 100
    assert all(len(s.split()) <= 250 for s in out)


def test_spans_hard_splits_giant_paragraph():
    text = "word " * 600  # one paragraph, 600 words
    out = fetch.spans(text, max_words=250, min_words=40)
    assert len(out) == 3
    assert all(len(s.split()) <= 250 for s in out)


def test_spans_merges_short_tail():
    text = ("word " * 200) + "\n\n" + ("word " * 10)  # tail below min_words
    out = fetch.spans(text, max_words=250, min_words=40)
    assert len(out) == 1
    assert len(out[0].split()) == 210


def test_spans_empty():
    assert fetch.spans("") == []
    assert fetch.spans(None) == []


def test_spans_tail_merge_never_exceeds_max_words():
    out = fetch.spans("word " * 251, max_words=250, min_words=40)
    assert all(len(s.split()) <= 250 for s in out)
    assert len(out) == 2  # merge skipped: 250+1 would exceed the cap


def test_spans_near_full_plus_short_tail_stays_split():
    text = ("word " * 245) + "\n\n" + ("word " * 10)
    out = fetch.spans(text, max_words=250, min_words=40)
    assert all(len(s.split()) <= 250 for s in out)
    assert len(out) == 2
