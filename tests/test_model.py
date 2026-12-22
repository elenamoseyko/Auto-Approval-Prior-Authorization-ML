import json
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
import pandas as pd

from src.evaluate import (
    BASE,
    TEST_START,
    VAL_START,
    choose,
    metrics,
    project,
    publish_replay,
    run,
    split,
)
from src.features import FEATURES, ROOT, build_features, cohorts, prepare, read_tables
from src.synthetic import examples


def sample():
    auth = pd.DataFrame(
        {
            "id": ["a1", "b2", "a3", "a4", "b5", "b6"],
            "pet_id": ["a", "b", "a", "a", "b", "b"],
            "service": ["scan", "scan", "visit", "scan", "visit", "scan"],
            "submission_date": [
                "2024-01-01",
                "2024-01-05",
                "2024-02-01",
                "2024-02-01",
                "2024-03-01",
                "2024-03-05",
            ],
            "decision_date": [
                "2024-01-30",
                "2024-03-03",
                None,
                "2024-02-02",
                "2024-03-02",
                None,
            ],
            "unit": [1] * 6,
            "auto_approved": [False, False, False, True, False, False],
            "clinical_reviewer": ["r", "r", None, "r", None, None],
            "authstatus": [
                "Approved",
                "Denied",
                "Pending",
                "Approved",
                "Approved",
                "Pending",
            ],
        }
    )
    claims = pd.DataFrame(
        {
            "claim_id": ["c1", "c2", "c3", "c4"],
            "pet_id": ["a", "a", "b", "a"],
            "claim_date": ["2024-01-01", "2024-02-01", "2023-01-13", "2025-03-01"],
            "claim_type": ["scan"] * 4,
        }
    )
    return prepare(auth, claims)


class FeatureTests(unittest.TestCase):
    def setUp(self):
        self.a, self.c = sample()
        self.f = build_features(self.a, self.c)

    def test_first_pet_record_has_no_other_pets_history(self):
        self.assertEqual(self.f.num_prev_approved_auths.tolist(), [0, 0, 1, 1, 0, 1])
        self.assertEqual(self.f.num_prev_denied_auths.tolist(), [0, 0, 0, 0, 0, 1])

    def test_simultaneous_submissions_do_not_leak(self):
        self.assertEqual(self.f.num_prev_auths.tolist(), [0, 0, 1, 1, 1, 2])
        self.assertEqual(self.f.prev_same_service.tolist(), [0, 0, 0, 1, 0, 1])

    def test_strict_claim_date_and_pet(self):
        self.assertEqual(self.f.num_prev_claims.tolist(), [0, 1, 1, 1, 1, 1])
        self.assertEqual(self.f.claims_last_90d.tolist(), [0, 0, 1, 1, 0, 0])
        self.assertEqual(self.f.days_since_last_claim.tolist()[0], -1)

    def test_pending_and_no_decision_time(self):
        f = build_features(self.a.drop(columns="decision_date"), self.c)
        self.assertTrue(f.num_prev_denied_auths.isna().all())
        self.assertFalse(
            set(FEATURES)
            & {
                "clinical_reviewer",
                "pet_name",
                "pet_id",
                "authstatus",
                "auto_approved",
                "reviewed",
                "provider_id",
                "num_prev_approved_auths",
                "num_prev_denied_auths",
            }
        )

    def test_changed_outcomes_do_not_change_predictors(self):
        self.a["authstatus"] = "Denied"
        pd.testing.assert_frame_equal(
            self.f[FEATURES], build_features(self.a, self.c)[FEATURES]
        )

    def test_unordered_dates(self):
        shuffled = build_features(self.a.iloc[::-1], self.c.iloc[::-1])
        pd.testing.assert_frame_equal(self.f, shuffled.sort_index())

    def test_each_route(self):
        self.assertEqual(
            list(cohorts(self.a)),
            [
                "manual",
                "manual",
                "pending",
                "existing rule",
                "unverified path",
                "pending",
            ],
        )

    def test_bad_records_fail(self):
        for col, value in [
            ("unit", 0),
            ("authstatus", "bad"),
            ("id", "b2"),
            ("submission_date", None),
            ("auto_approved", "maybe"),
        ]:
            with self.subTest(col=col):
                b = self.a.copy()
                b[col] = b[col].astype(object)
                b.loc[0, col] = value
                with self.assertRaises(ValueError):
                    prepare(b, self.c)


class PolicyTests(unittest.TestCase):
    def test_inclusive_threshold_and_complements(self):
        m = metrics([1, 0, 0, 1], [0.95, 0.9, 0.8, 0.5], 0.9)
        self.assertEqual([m[k] for k in ("tp", "fp", "tn", "fn")], [1, 1, 1, 1])
        self.assertEqual(m["auto"] + m["manual"], 4)
        self.assertEqual(m["precision"], 0.5)
        self.assertEqual(m["recall"], 0.5)

    def test_empty_candidate_set_is_not_perfect(self):
        m = metrics([1, 0], [0.4, 0.55], 0.9)
        self.assertIsNone(m["precision"])
        self.assertEqual(m["manual"], 2)
        self.assertEqual(metrics([1], [1], None)["auto"], 0)

    def test_costs_and_audits(self):
        s = project(
            metrics([1, 0, 0, 1], [0.95, 0.9, 0.8, 0.5], 0.9),
            dict(
                BASE,
                volume=100,
                minutes=12,
                hourly=50,
                audit=20,
                errorCost=12,
                monthlyCost=75,
            ),
        )
        self.assertEqual((s["hours"], s["net"]), (8, 25))
        with self.assertRaises(ValueError):
            project({"n": 1}, dict(BASE, hourly=-1))

    def test_original_export_blocked(self):
        with TemporaryDirectory() as d, self.assertRaises(ValueError):
            publish_replay({"dataset": "original"}, pd.DataFrame(), d)

    def test_time_boundaries(self):
        d = pd.DataFrame(
            {
                "id": range(7),
                "when": pd.to_datetime(
                    [
                        "2024-03-30",
                        "2024-03-31",
                        VAL_START,
                        "2024-05-31",
                        TEST_START,
                        "2024-07-01",
                        "2024-07-02",
                    ]
                ),
                "y": [0, 1, 0, 1, 0, 1, None],
                "cohort": ["manual"] * 6 + ["pending"],
            }
        )
        t, v, h = split(d)
        self.assertEqual([list(p.id) for p in (t, v, h)], [[0, 1], [2, 3], [4, 5]])
        with self.assertRaises(ValueError):
            choose(v, t)

    def test_no_eligible_model_means_no_automation(self):
        class Fixed:
            def fit(self, x, y):
                return self

            def predict_proba(self, x):
                return np.array([[0.5, 0.5]] * len(x))

        train = pd.DataFrame({k: [1, 2] for k in FEATURES})
        train["y"] = [1, 0]
        train["when"] = pd.Timestamp("2023-01-01")
        with patch("src.evaluate.candidates", return_value=[("constant", Fixed())]):
            _, cut, *_ = choose(train, train.assign(when=pd.Timestamp("2024-01-01")))
        self.assertIsNone(cut)


class PublicationTests(unittest.TestCase):
    def test_generated_workbooks_match_generator(self):
        raw = examples()
        for got, expected in zip(
            read_tables("synthetic"), prepare(raw["PriorAuth"], raw["Claims"])
        ):
            pd.testing.assert_frame_equal(
                got.fillna(""), expected.fillna(""), check_dtype=False
            )

    def test_reports_and_demo_reproduce(self):
        for dataset in ["original", "synthetic"]:
            result, test = run(dataset)
            saved = json.loads((ROOT / "reports" / (dataset + ".json")).read_text())
            for k in (
                "cutoff",
                "model",
                "cohort_counts",
                "split",
                "test",
                "fixed_rf_090",
                "projection",
                "by_service",
            ):
                self.assertEqual(result[k], saved[k])
            self.assertTrue(test.when.ge(TEST_START).all())
            self.assertTrue(test.cohort.eq("manual").all())
            if dataset == "synthetic":
                from pathlib import Path

                with TemporaryDirectory() as d:
                    publish_replay(result, test, d)
                    self.assertEqual(
                        (Path(d) / "replay.json").read_bytes(),
                        (ROOT / "docs/replay.json").read_bytes(),
                    )
