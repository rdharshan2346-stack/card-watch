"""One visitor's private demo: a payment stream, the monitor and the alert list."""
from collections import deque

from .engine import DEFAULT_RULES, Monitor
from .evaluate import Scorer
from .simulator import Simulator

START_PAYMENTS = 4000        # already processed when you open the page
MAX_PAYMENTS = 9000          # the demo stops here, so memory stays small
KEEP_ALERTS = 30
LIMITS = {                   # what the sliders are allowed to set
    "window_s": (60, 3600),
    "max_tx_in_window": (2, 12),
    "max_speed_kmh": (200, 5000),
    "min_distance_km": (10, 1000),
    "max_zscore": (1.0, 10.0),
    "min_history": (5, 60),
    "max_declines_in_window": (1, 6),
}


class Session:
    def __init__(self, seed, start_payments=START_PAYMENTS):
        self.sim = Simulator(seed)
        self.start = self.sim.now
        self.rules = dict(DEFAULT_RULES)
        self.history = []                     # (tx, fraud), oldest first
        self.verdicts = {}                    # alert id -> "fraud" / "false_alarm"
        self.flagged_ids = set()              # every payment ever flagged
        self.version = 0                      # goes up when the rules change
        self._reset()
        for _ in range(start_payments):
            self.step()

    def _reset(self):
        self.monitor = Monitor(self.rules)
        self.scorer = Scorer()
        self.alerts = deque(maxlen=KEEP_ALERTS)
        self.card_log = {}                    # card -> its last payments
        self.merchant_cards = {}              # merchant -> cards flagged there
        self.latest = deque(maxlen=9)

    @property
    def finished(self):
        return len(self.history) >= MAX_PAYMENTS

    def step(self):
        if self.finished:
            return
        tx, fraud = self.sim.next()
        self.history.append((tx, fraud))
        self._process(tx, fraud)

    def _process(self, tx, fraud):
        alerts = self.monitor.check(tx)
        self.scorer.add(tx, fraud, alerts)
        log = self.card_log.setdefault(tx.card, deque(maxlen=6))
        row = self._row(tx)
        row["flagged"] = bool(alerts)
        if alerts:
            self.flagged_ids.add(tx.id)
            cards = self.merchant_cards.setdefault(tx.merchant, set())
            self.alerts.append({
                **row,
                "alerts": alerts,
                "history": list(log),
                "others": sorted(cards - {tx.card})[:6],
                "truth": fraud[0] if fraud else None,
            })
            cards.add(tx.card)
        log.append(row)
        self.latest.append(row)

    def _row(self, tx):
        return {"id": tx.id, "card": tx.card, "at": tx.ts - self.start,
                "amount": tx.amount, "city": tx.city, "merchant": tx.merchant,
                "approved": tx.approved}

    def set_rules(self, values):
        """Change thresholds and re-check every payment from the beginning."""
        new = dict(self.rules)
        for key, value in values.items():
            if key not in LIMITS or isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError("unknown rule or not a number")
            low, high = LIMITS[key]
            if not low <= value <= high:       # also rejects NaN
                raise ValueError(f"{key} must be between {low} and {high}")
            new[key] = value if key == "max_zscore" else int(value)
        if new == self.rules:
            return
        self.rules = new
        self.version += 1
        self._reset()
        for tx, fraud in self.history:
            self._process(tx, fraud)

    def review(self, alert_id, verdict):
        if verdict not in ("fraud", "false_alarm"):
            raise ValueError("verdict must be fraud or false_alarm")
        if alert_id not in self.flagged_ids:
            raise ValueError("that payment was never flagged")
        self.verdicts[alert_id] = verdict

    def snapshot(self):
        alerts = [{k: v for k, v in a.items() if k != "truth"} for a in reversed(self.alerts)]
        # the answer is shown only for payments you have already judged
        reviewed = {}
        for alert_id, verdict in self.verdicts.items():
            fraud = self.history[alert_id - 1][1]        # ids start at 1
            reviewed[str(alert_id)] = {"verdict": verdict, "truth": fraud[0] if fraud else None}
        return {"type": "state", "version": self.version, "rules": self.rules,
                "alerts": alerts, "reviewed": reviewed,
                "latest": list(reversed(self.latest)), "score": self.scorer.summary(),
                "finished": self.finished}
