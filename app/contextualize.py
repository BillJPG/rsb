import re

# Deictic / continuation markers that signal the query leans on the prior turn. Whole-word,
# case-insensitive. ponytail: keyword heuristic, known ceiling (misses back-references phrased
# without a marker word, and English-only); upgrade path = a classifier only if the miss rate
# proves it matters.
_DEICTIC = {
    "this", "that", "these", "those", "it", "its", "they", "them", "their",
    "same", "such", "above", "previous", "prior", "related", "next", "else",
    "another", "instead", "here", "aforementioned", "former", "latter",
}
_WORD = re.compile(r"[a-z]+")


def looks_contextual(query: str) -> bool:
    return any(w in _DEICTIC for w in _WORD.findall((query or "").lower()))
