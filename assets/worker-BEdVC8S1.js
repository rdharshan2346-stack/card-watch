let e=null;async function t(t){let{loadPyodide:n}=await import(
/* @vite-ignore */
`${t}pyodide/pyodide.mjs`),r=await n({indexURL:`${t}pyodide/`}),i={"rules.json":`{
  "window_s": 600,
  "max_tx_in_window": 5,
  "max_speed_kmh": 900,
  "min_distance_km": 100,
  "max_zscore": 4.0,
  "min_history": 20,
  "max_declines_in_window": 2
}
`,"browser.py":`"""Runs one Session inside the visitor's browser (the no-server demo)."""
import json
import random

from monitor.session import Session

session = Session(random.randrange(1_000_000))
paused = False


def state():
    return json.dumps({**session.snapshot(), "paused": paused})


def tick(payments=2):
    if paused or session.finished:
        return None
    for _ in range(payments):
        session.step()
    return state()


def handle(text):
    """Apply one message from the dashboard, with the same checks as the server."""
    global paused
    try:
        message = json.loads(text)
        kind = message.get("type")
        if kind == "rules" and isinstance(message.get("values"), dict):
            session.set_rules(message["values"])
        elif kind == "review" and isinstance(message.get("id"), int):
            session.review(message["id"], message.get("verdict"))
        elif kind == "pause" and isinstance(message.get("paused"), bool):
            paused = message["paused"]
        else:
            raise ValueError("unknown message")
    except ValueError as error:
        return json.dumps({"type": "error", "text": str(error)})
    return state()
`,"monitor/__init__.py":``,"monitor/engine.py":`"""The rule engine: one transaction in, a list of alerts out.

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
`,"monitor/evaluate.py":`"""Compare the alerts with the known answers. Run: python -m monitor.evaluate"""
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
`,"monitor/session.py":`"""One visitor's private demo: a payment stream, the monitor and the alert list."""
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
`,"monitor/simulator.py":`"""Makes up card payments, with a known answer (fraud or not) for each one.

All of it is invented. The point of the labels is to measure how often the
rules are right and how often they cry wolf. Normal behaviour deliberately
includes things that LOOK like fraud: festival shopping, several quick small
payments, online purchases billed from another city, real trips.
"""
import random

from .engine import Tx, km

CITIES = {
    "Chennai": (13.08, 80.27), "Bengaluru": (12.97, 77.59), "Hyderabad": (17.38, 78.49),
    "Mumbai": (19.08, 72.88), "Pune": (18.52, 73.86), "Delhi": (28.61, 77.21),
    "Kolkata": (22.57, 88.36), "Ahmedabad": (23.03, 72.58), "Jaipur": (26.91, 75.79),
    "Kochi": (9.93, 76.27), "Lucknow": (26.85, 80.95), "Nellore": (14.44, 79.99),
}
SHOPS = ["Grocery", "Fuel", "Pharmacy", "Restaurant", "Clothing", "Mobile recharge"]
RISKY = ["Gift cards", "Electronics resale", "Gaming credits"]
WARMUP = 1500      # payments with no fraud, so every card builds some history


class Simulator:
    def __init__(self, seed=1, cards=60, start=1_800_000_000):
        self.r = random.Random(seed)
        self.now = start
        self.next_id = 1
        self.queue = []   # planned payments: (due time, order, fields, label)
        self.order = 0
        self.episodes = 0
        self.cards = {}
        for i in range(cards):
            home = self.r.choice(list(CITIES))
            self.cards[f"card {1000 + i}"] = {
                "city": home,
                "usual": self.r.uniform(300, 2500),
                "busy_until": 0,
            }

    # -- helpers --------------------------------------------------------
    def _plan(self, delay, card, amount, city, merchant, fraud=None, approved=True):
        if fraud:
            fraud = (fraud, self.episodes)
        self.order += 1
        self.queue.append((self.now + delay, self.order, card, round(amount, 2),
                           city, merchant, fraud, approved))

    def _amount(self, card):
        usual = self.cards[card]["usual"]
        return max(20.0, self.r.gauss(usual, usual * 0.35))

    def _far_city(self, city):
        lat, lon = CITIES[city]
        return self.r.choice([c for c, (a, b) in CITIES.items() if km(lat, lon, a, b) > 500])

    # -- scenarios ------------------------------------------------------
    def _normal(self, card):
        c = self.cards[card]
        roll = self.r.random()
        shop = f"{self.r.choice(SHOPS)}, {c['city']}"
        if roll < 0.006:                       # honest big purchase
            self._plan(0, card, c["usual"] * self.r.uniform(3, 7), c["city"],
                       f"Jewellery, {c['city']}")
        elif roll < 0.010:                     # honest quick run of small payments
            for k in range(self.r.randint(5, 7)):
                self._plan(k * 60, card, self._amount(card) * 0.3, c["city"],
                           f"Food court, {c['city']}")
            c["busy_until"] = self.now + 900
        elif roll < 0.014:                     # online order billed from another city
            other = self._far_city(c["city"])
            self._plan(0, card, self._amount(card), other, f"Online store, {other}")
        elif roll < 0.018:                     # real trip: the card moves after a flight
            other = self._far_city(c["city"])
            lat, lon = CITIES[c["city"]]
            flight = int(km(lat, lon, *CITIES[other]) / 500 * 3600) + 7200
            self._plan(flight, card, self._amount(card), other, f"Restaurant, {other}")
            c["busy_until"] = self.now + flight + 1
            c["city"] = other
        else:
            self._plan(0, card, self._amount(card), c["city"], shop)

    def _fraud(self, card):
        c = self.cards[card]
        kind = self.r.choice(["burst", "clone", "cashout", "testing", "quiet"])
        place = c["city"]
        self.episodes += 1
        risky = self.r.choice(RISKY)
        if kind == "burst":                    # stolen card, used quickly
            for k in range(self.r.randint(7, 9)):
                self._plan(k * self.r.randint(25, 60), card, self._amount(card) * 0.8,
                           place, f"{risky}, {place}", fraud=kind)
        elif kind == "clone":                  # copy of the card used far away
            other = self._far_city(place)
            self._plan(0, card, self._amount(card), place,      # the real owner pays
                       f"{self.r.choice(SHOPS)}, {place}")
            self._plan(self.r.randint(120, 900), card, self._amount(card) * 1.5, other,
                       f"{risky}, {other}", fraud=kind)
        elif kind == "cashout":                # one very large purchase
            self._plan(0, card, c["usual"] * self.r.uniform(5, 14), place,
                       f"{risky}, {place}", fraud=kind)
        elif kind == "testing":                # guessing details until it works
            for k in range(4):
                self._plan(k * 20, card, self.r.uniform(1, 20), place,
                           f"{risky}, {place}", fraud=kind, approved=False)
            self._plan(100, card, self._amount(card) * 2, place,
                       f"{risky}, {place}", fraud=kind)
        else:                                  # looks completely normal
            self._plan(0, card, self._amount(card), place,
                       f"{self.r.choice(SHOPS)}, {place}", fraud=kind)
        c["busy_until"] = self.now + 900

    # -- the stream -----------------------------------------------------
    def next(self):
        """Return (Tx, fraud), in time order. fraud is None or (kind, episode)."""
        while True:
            if self.queue:
                first = min(self.queue)
                if first[0] <= self.now:
                    self.queue.remove(first)
                    ts, _, card, amount, city, merchant, fraud, approved = first
                    lat, lon = CITIES[city]
                    tx = Tx(self.next_id, card, ts, amount, city, lat, lon,
                            merchant, approved)
                    self.next_id += 1
                    return tx, fraud
            # nothing is due: let time pass and let somebody buy something
            self.now += self.r.randint(5, 45)
            free = [k for k, c in self.cards.items() if c["busy_until"] <= self.now]
            if free:
                card = self.r.choice(free)
                if self.next_id > WARMUP and self.r.random() < 0.012:
                    self._fraud(card)
                else:
                    self._normal(card)
`};r.FS.mkdirTree(`/app/monitor`);for(let[e,t]of Object.entries(i))r.FS.writeFile(`/app/${e}`,t);r.runPython(`import sys; sys.path.insert(0, "/app")`),e=r.pyimport(`browser`),self.postMessage(e.state()),setInterval(()=>{let t=e.tick();t&&self.postMessage(t)},1e3)}self.onmessage=({data:n})=>{n.type===`start`?t(n.base).catch(e=>{console.error(e),self.postMessage(JSON.stringify({type:`failed`}))}):e&&self.postMessage(e.handle(JSON.stringify(n)))};