"""Compare the alerts with the known answers. Run: python -m monitor.evaluate"""
import time

from .engine import Monitor
from .simulator import WARMUP, Simulator

RULE_NAMES = ["velocity", "impossible_travel", "unusual_amount", "repeated_declines"]


class Scorer:
    """Keeps count of how often the alerts are right, one transaction at a time."""

    def __init__(self, skip=WARMUP):
        self.skip = skip
        self.checked = self.flagged = self.right = self.fraud = 0
        self.per_rule = {name: [0, 0] for name in RULE_NAMES}     # [fired, correct]
        self.episodes, self.caught = {}, set()

    def add(self, tx, fraud, alerts):
        if tx.id <= self.skip:
            return
        self.checked += 1
        if fraud:
            self.fraud += 1
            self.episodes[fraud[1]] = fraud[0]
        if alerts:
            self.flagged += 1
            if fraud:
                self.right += 1
                self.caught.add(fraud[1])
            for a in alerts:
                self.per_rule[a["rule"]][0] += 1
                self.per_rule[a["rule"]][1] += bool(fraud)

    def summary(self):
        by_kind = {}
        for ep, kind in self.episodes.items():
            total, got = by_kind.get(kind, (0, 0))
            by_kind[kind] = (total + 1, got + (ep in self.caught))
        return {
            "checked": self.checked,
            "flagged": self.flagged,
            "right": self.right,
            "fraud": self.fraud,
            "precision": self.right / self.flagged if self.flagged else None,
            "recall": self.right / self.fraud if self.fraud else None,
            "episodes": len(self.episodes),
            "episodes_caught": len(self.caught),
            "rules": {k: {"fired": f, "right": c} for k, (f, c) in self.per_rule.items()},
            "kinds": {k: {"total": t, "caught": g} for k, (t, g) in by_kind.items()},
        }


def score(history, rules=None, skip=WARMUP):
    """history: list of (tx, fraud). Returns precision and recall numbers."""
    monitor, scorer = Monitor(rules), Scorer(skip)
    for tx, fraud in history:
        scorer.add(tx, fraud, monitor.check(tx))
    return scorer.summary()


def main():
    pct = lambda x: "-" if x is None else f"{x:.0%}"
    for seed in (1, 2, 3):
        sim = Simulator(seed)
        history = [sim.next() for _ in range(20_000)]
        s = score(history)
        print(f"seed {seed}: {s['checked']:,} checked, {s['flagged']} flagged, "
              f"precision {pct(s['precision'])}, recall {pct(s['recall'])}, "
              f"fraud cases caught {s['episodes_caught']}/{s['episodes']}")
        for name, v in s["rules"].items():
            print(f"    {name:18s} fired {v['fired']:4d}  right {pct(v['right'] / v['fired'] if v['fired'] else None)}")
        print("    by type:", {k: f"{v['caught']}/{v['total']}" for k, v in s["kinds"].items()})

    sim = Simulator(9)
    history = [sim.next() for _ in range(100_000)]
    monitor = Monitor()
    t = time.perf_counter()
    for tx, _ in history:
        monitor.check(tx)
    print(f"speed: {(time.perf_counter() - t) / len(history) * 1e6:.1f} microseconds per check")


if __name__ == "__main__":
    main()
