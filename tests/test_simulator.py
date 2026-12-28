import unittest

from monitor.simulator import WARMUP, Simulator


class SimulatorTests(unittest.TestCase):
    def test_time_order_and_no_early_fraud(self):
        for seed in range(5):
            sim = Simulator(seed)
            last = 0
            for _ in range(5000):
                tx, fraud = sim.next()
                self.assertGreaterEqual(tx.ts, last)
                last = tx.ts
                if tx.id <= WARMUP:
                    self.assertIsNone(fraud)

    def test_same_seed_same_stream(self):
        a, b = Simulator(4), Simulator(4)
        self.assertEqual([a.next() for _ in range(3000)], [b.next() for _ in range(3000)])


if __name__ == "__main__":
    unittest.main()
