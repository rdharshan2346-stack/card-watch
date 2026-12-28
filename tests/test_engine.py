import random
import statistics
import unittest

from monitor.engine import CardState, Monitor, Tx, km

CHENNAI, DELHI = ("Chennai", 13.08, 80.27), ("Delhi", 28.61, 77.21)


def tx(i, ts, amount=500, place=CHENNAI, card="c1", approved=True):
    return Tx(i, card, ts, amount, place[0], place[1], place[2], "shop", approved)


def rules_of(alerts):
    return [a["rule"] for a in alerts]


class Velocity(unittest.TestCase):
    def test_sixth_payment_in_ten_minutes_is_flagged(self):
        m = Monitor()
        results = [rules_of(m.check(tx(i, i * 60))) for i in range(6)]
        self.assertEqual(results[:5], [[]] * 5)
        self.assertEqual(results[5], ["velocity"])

    def test_old_payments_leave_the_window(self):
        m = Monitor()
        for i in range(20):
            self.assertEqual(m.check(tx(i, i * 700)), [])

    def test_matches_a_slow_but_obvious_version(self):
        rnd = random.Random(7)
        for _ in range(200):
            m, times, ts = Monitor(), {}, 0
            for i in range(200):
                ts += rnd.randint(0, 200)
                card = rnd.choice("ab")
                seen = times.setdefault(card, [])
                expected = sum(1 for t in seen if ts - t <= 600) + 1 > 5
                self.assertEqual("velocity" in rules_of(m.check(tx(i, ts, card=card))), expected)
                seen.append(ts)


class Travel(unittest.TestCase):
    def test_distance(self):
        self.assertAlmostEqual(km(*CHENNAI[1:], *DELHI[1:]), 1756, delta=15)

    def test_too_fast_is_flagged(self):
        m = Monitor()
        m.check(tx(1, 0))
        self.assertEqual(rules_of(m.check(tx(2, 1200, place=DELHI))), ["impossible_travel"])

    def test_a_real_flight_is_not_flagged(self):
        m = Monitor()
        m.check(tx(1, 0))
        self.assertEqual(m.check(tx(2, 4 * 3600, place=DELHI)), [])

    def test_going_home_after_a_suspicious_place_is_not_flagged(self):
        m = Monitor()
        m.check(tx(1, 0))
        m.check(tx(2, 700, place=DELHI))
        self.assertEqual(m.check(tx(3, 1400)), [])


class Amount(unittest.TestCase):
    def test_needs_history(self):
        m = Monitor()
        for i in range(5):
            m.check(tx(i, i * 3600, amount=500 + i))
        self.assertEqual(m.check(tx(9, 100_000, amount=90_000)), [])

    def test_big_payment_is_compared_with_history_without_itself(self):
        m = Monitor()
        for i in range(30):
            m.check(tx(i, i * 3600, amount=500 + (i % 5) * 20))
        alerts = m.check(tx(99, 200_000, amount=5000))
        self.assertEqual(rules_of(alerts), ["unusual_amount"])
        self.assertEqual(alerts[0]["usual"], 540)

    def test_running_average_matches_the_statistics_module(self):
        rnd = random.Random(3)
        values = [rnd.uniform(1, 10_000) for _ in range(1000)]
        s = CardState()
        for v in values:
            s.add_amount(v)
        self.assertAlmostEqual(s.mean, statistics.mean(values), places=6)
        self.assertAlmostEqual(s.std(), statistics.stdev(values), places=6)


class Other(unittest.TestCase):
    def test_third_decline_is_flagged(self):
        m = Monitor()
        out = [rules_of(m.check(tx(i, i * 20, approved=False))) for i in range(3)]
        self.assertEqual(out, [[], [], ["repeated_declines"]])

    def test_wrong_time_order_is_refused(self):
        m = Monitor()
        m.check(tx(1, 100))
        with self.assertRaises(ValueError):
            m.check(tx(2, 50))


if __name__ == "__main__":
    unittest.main()
