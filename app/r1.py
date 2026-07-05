import logging
import random
import uuid

from . import r3

log = logging.getLogger("rsb.r1")


def krippendorff_alpha(units: list[list[float]]) -> float:
    """Interval-metric Krippendorff's alpha over units (each unit = ratings
    from >=2 raters).

    alpha = 1 - Do/De. Do = mean within-unit squared difference (per unit
    normalized by m-1, averaged over all pairable values). De = mean squared
    difference over ALL pairable values (the chance baseline). Perfect
    agreement -> Do=0 -> 1.0; zero total variance -> De=0 -> 1.0.
    Units with <2 ratings are not pairable and are dropped.
    """
    pairable = [[float(x) for x in u if x is not None]
                for u in units if len([x for x in u if x is not None]) >= 2]
    n = sum(len(u) for u in pairable)
    if n == 0:
        return 1.0

    do_num = 0.0
    for u in pairable:
        m = len(u)
        s = sum((u[i] - u[j]) ** 2 for i in range(m) for j in range(m)
                if i != j)
        do_num += s / (m - 1)
    do = do_num / n

    allv = [x for u in pairable for x in u]
    n_all = len(allv)
    de = (sum((allv[i] - allv[j]) ** 2 for i in range(n_all)
             for j in range(n_all) if i != j)
          / (n_all * (n_all - 1)))
    if de == 0:
        return 1.0
    return 1.0 - do / de
