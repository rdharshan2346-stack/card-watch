"""The rule engine: one transaction in, a list of alerts out.

Each card keeps a small memory: recent payment times, the last trusted
location and a running average of amounts. A transaction is checked against
that memory FIRST and added to it AFTERWARDS, so it is never compared with itself.
"""
import json
import math
from collections import deque
from dataclasses import dataclass
from pathlib import Path

DEFAULT_RULES = json.loads((Path(__file__).parent.parent / "rules.json").read_text())


@dataclass(frozen=True)
class Tx:
    id: int
    card: str
    ts: int            # seconds
    amount: float      # rupees
    city: str
    lat: float
    lon: float
    merchant: str
    approved: bool = True


def km(lat1, lon1, lat2, lon2):
    """Haversine formula: distance between two points on a round Earth."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


class CardState:
    def __init__(self):
        self.recent = deque()      # times of payments inside the window
        self.declines = deque()    # times of declined payments inside the window
        self.last = None           # last trusted (ts, lat, lon, city)
        self.n = 0                 # approved payments seen
        self.mean = 0.0
        self.m2 = 0.0              # sum of squared differences (Welford's method)

    def std(self):
        return math.sqrt(self.m2 / (self.n - 1)) if self.n > 1 else 0.0

    def add_amount(self, amount):
        # Welford: update mean and spread without storing every old amount
        self.n += 1
        delta = amount - self.mean
        self.mean += delta / self.n
        self.m2 += delta * (amount - self.mean)


class Monitor:
    def __init__(self, rules=None):
        self.rules = dict(DEFAULT_RULES, **(rules or {}))
        self.cards = {}
        self.last_ts = None

    def check(self, tx):
        """Return the alerts for this transaction: [{"rule": ..., "why": ...}]."""
        if self.last_ts is not None and tx.ts < self.last_ts:
            raise ValueError("transactions must arrive in time order")
        self.last_ts = tx.ts

        r = self.rules
        s = self.cards.setdefault(tx.card, CardState())
        alerts = []

        # forget anything older than the time window
        for q in (s.recent, s.declines):
            while q and tx.ts - q[0] > r["window_s"]:
                q.popleft()

        # 1. velocity: too many payments in a short time
        count = len(s.recent) + 1
        if count > r["max_tx_in_window"]:
            alerts.append({"rule": "velocity",
                           "why": f"{count} payments in {r['window_s'] // 60} minutes"})

        # 2. repeated attempts: several declines close together
        declines = len(s.declines) + (0 if tx.approved else 1)
        if declines > r["max_declines_in_window"]:
            alerts.append({"rule": "repeated_declines",
                           "why": f"{declines} declined tries in {r['window_s'] // 60} minutes"})

        # 3. impossible travel: too far from the last place, too soon
        travelled_too_fast = False
        if s.last:
            last_ts, lat, lon, city = s.last
            distance = km(lat, lon, tx.lat, tx.lon)
            seconds = max(tx.ts - last_ts, 1)
            speed = distance / (seconds / 3600)
            if distance > r["min_distance_km"] and speed > r["max_speed_kmh"]:
                travelled_too_fast = True
                alerts.append({"rule": "impossible_travel",
                               "why": f"{city} to {tx.city}: {distance:,.0f} km in "
                                      f"{_span(seconds)}",
                               "from": city, "to": tx.city,
                               "km": round(distance), "seconds": seconds,
                               "kmh": round(speed)})

        # 4. unusual amount: far above what this card normally spends
        if s.n >= r["min_history"]:
            std = s.std()
            if std > 0 and (tx.amount - s.mean) / std > r["max_zscore"]:
                alerts.append({"rule": "unusual_amount",
                               "why": f"₹{tx.amount:,.0f} against a usual ₹{s.mean:,.0f}",
                               "usual": round(s.mean), "z": round((tx.amount - s.mean) / std, 1)})

        # only now remember this transaction
        s.recent.append(tx.ts)
        if not tx.approved:
            s.declines.append(tx.ts)
        else:
            s.add_amount(tx.amount)
            # a suspicious location is not trusted, otherwise the card's next
            # normal payment at home would be flagged as "travel" too
            if not travelled_too_fast:
                s.last = (tx.ts, tx.lat, tx.lon, tx.city)
        return alerts


def _span(seconds):
    if seconds < 3600:
        return f"{max(seconds // 60, 1)} min"
    return f"{seconds / 3600:.1f} h"
