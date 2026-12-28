"""Makes up card payments, with a known answer (fraud or not) for each one.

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
