import json
import unittest

from monitor.evaluate import score
from monitor.session import Session


class SessionTests(unittest.TestCase):
    def test_live_numbers_match_a_full_replay(self):
        s = Session(1)
        self.assertEqual(s.snapshot()["score"], score(s.history))

    def test_changing_rules_rechecks_everything(self):
        s = Session(1)
        before = s.snapshot()["score"]
        s.set_rules({"max_zscore": 2.0})
        after = s.snapshot()["score"]
        self.assertEqual(after, score(s.history, {"max_zscore": 2.0}))
        self.assertGreater(after["flagged"], before["flagged"])

    def test_bad_rule_values_are_refused(self):
        s = Session(1, start_payments=10)
        for bad in ({"window_s": 0}, {"nope": 1}, {"max_zscore": float("nan")},
                    {"max_zscore": "3"}, {"min_history": True}):
            with self.assertRaises(ValueError):
                s.set_rules(bad)

    def test_truth_is_hidden_until_reviewed(self):
        s = Session(2)
        first = s.snapshot()["alerts"][0]
        self.assertNotIn("truth", first)
        s.review(first["id"], "false_alarm")
        again = s.snapshot()["alerts"][0]
        self.assertIn("truth", again)
        self.assertEqual(again["verdict"], "false_alarm")
        json.dumps(s.snapshot(), allow_nan=False)


if __name__ == "__main__":
    unittest.main()
