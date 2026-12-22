"""Fit on the past, lock a policy on validation, replay it on a later cohort."""

import json
import math
from pathlib import Path

import numpy as np
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from xgboost import XGBClassifier

from .features import FEATURES, ROOT, model_frame, read_tables

VAL_START = "2024-04-01"
TEST_START = "2024-06-01"
TARGET = 0.95
SUPPORT = 10
GRID = range(40, 101)
SEED = 42
BASE = {
    "volume": 1000,
    "minutes": 15,
    "hourly": 48,
    "errorCost": 150,
    "monthlyCost": 900,
    "audit": 10,
}


def split(frame):
    d = frame[frame.cohort.eq("manual")].sort_values(["when", "id"])
    train = d[d.when < VAL_START]
    val = d[(d.when >= VAL_START) & (d.when < TEST_START)]
    test = d[d.when >= TEST_START]
    if any(part.y.nunique() != 2 or part.y.isna().any() for part in (train, val, test)):
        raise ValueError(
            "Each chronological fold must have labeled cases from both classes"
        )
    return train, val, test


def candidates():
    specs = {
        "Logistic regression": LogisticRegression(max_iter=2000, random_state=SEED),
        "Random forest": RandomForestClassifier(
            n_estimators=200, min_samples_leaf=3, random_state=SEED, n_jobs=1
        ),
        "XGBoost": XGBClassifier(
            n_estimators=100,
            max_depth=3,
            learning_rate=0.05,
            eval_metric="logloss",
            random_state=SEED,
            n_jobs=1,
        ),
    }
    for name, model in specs.items():
        prep = ColumnTransformer(
            [
                ("continuous", StandardScaler(), FEATURES[1:]),
                (
                    "type",
                    OneHotEncoder(handle_unknown="ignore", sparse_output=False),
                    ["service"],
                ),
            ]
        )
        yield name, Pipeline([("transform", prep), ("model", model)])


def ratio(a, b):
    return a / b if b else None


def wilson(tp, count):
    """Descriptive interval for a binomial proportion, ignoring clustering by pet."""
    if not count:
        return None
    z = 1.95996398454
    p = tp / count
    center = p + z * z / (2 * count)
    half = z * math.sqrt((p * (1 - p) + z * z / (4 * count)) / count)
    return [
        max(0, (center - half) / (1 + z * z / count)),
        min(1, (center + half) / (1 + z * z / count)),
    ]


def metrics(y, score, cut):
    y, score = np.asarray(y), np.asarray(score)
    if (
        not len(y)
        or y.shape != score.shape
        or not np.isin(y, [0, 1]).all()
        or not ((0 <= score) & (score <= 1)).all()
    ):
        raise ValueError("Expected paired labels and scores in [0,1]")
    yes = (score >= cut) if cut is not None else np.zeros(len(y), dtype=bool)
    tp = int((yes & (y == 1)).sum())
    fp = int((yes & (y == 0)).sum())
    n = len(y)
    total = int((y == 1).sum())
    return {
        "cutoff": cut,
        "n": n,
        "positives": total,
        "auto": tp + fp,
        "manual": n - tp - fp,
        "tp": tp,
        "fp": fp,
        "fn": total - tp,
        "tn": n - total - fp,
        "automation": (tp + fp) / n,
        "precision": ratio(tp, tp + fp),
        "recall": ratio(tp, total),
        "f1": ratio(2 * tp, total + tp + fp),
        "precision_interval": wilson(tp, tp + fp),
    }


def project(m, assumptions=BASE):
    """Monthly expected case counts, time and USD under explicitly illustrative assumptions."""
    if (
        set(assumptions) != set(BASE)
        or any(v < 0 or not math.isfinite(v) for v in assumptions.values())
        or assumptions["audit"] > 100
    ):
        raise ValueError(
            "Expected nonnegative finite inputs and an audit percentage up to 100"
        )
    quantity = assumptions["volume"]
    auto = quantity * m["auto"] / m["n"]
    audits = auto * assumptions["audit"] / 100
    hours = (auto - audits) * assumptions["minutes"] / 60
    exposure = quantity * m["fp"] / m["n"] * assumptions["errorCost"]
    value = hours * assumptions["hourly"]
    return {
        "auto": auto,
        "manual": quantity - auto,
        "audits": audits,
        "hours": hours,
        "capacity_value": value,
        "error_allowance": exposure,
        "net": value - exposure - assumptions["monthlyCost"],
    }


def scores(model, frame):
    return model.predict_proba(frame[FEATURES])[:, 1].round(8)


def choose(train, val):
    """No test argument. Select max coverage under a validation precision and support constraint."""
    if train.when.max() >= val.when.min():
        raise ValueError("Validation must follow training")
    all_models, comparison, qualified = {}, {}, []
    for name, model in candidates():
        model.fit(train[FEATURES], train.y)
        pred = scores(model, val)
        all_models[name] = model
        curve = [metrics(val.y, pred, t / 100) for t in GRID]
        passed = [p for p in curve if p["auto"] >= SUPPORT and p["precision"] >= TARGET]
        best = max(
            passed, key=lambda p: (p["auto"], p["precision"], p["cutoff"]), default=None
        )
        brier = float(brier_score_loss(val.y, pred))
        comparison[name] = {
            "avg_precision": float(average_precision_score(val.y, pred)),
            "brier": brier,
            "candidate": best,
        }
        if best:
            qualified.append(
                (best["auto"], best["precision"], -brier, name, best["cutoff"])
            )
    if qualified:
        _, _, _, name, cut = max(qualified)
    else:
        # The best Brier model may be inspected offline. No request clears the release rule.
        name = min(comparison, key=lambda k: comparison[k]["brier"])
        cut = None
    return name, cut, all_models, comparison


def run(dataset):
    a, c = read_tables(dataset)
    frame = model_frame(a, c)
    train, val, test = split(frame)
    name, cut, models, comparison = choose(train, val)
    test = test.copy()
    test["score"] = scores(models[name], test)
    primary = metrics(test.y, test.score, cut)
    # Legacy cutoff is a fixed audit, never an input to selection.
    fixed = metrics(test.y, scores(models["Random forest"], test), 0.9)
    result = {
        "dataset": dataset,
        "cohort_counts": frame.cohort.value_counts().to_dict(),
        "split": {
            label: {
                "n": len(d),
                "pets": d.pet_id.nunique(),
                "approvals": int(d.y.sum()),
                "first": str(d.when.min().date()),
                "last": str(d.when.max().date()),
            }
            for label, d in zip(("training", "validation", "test"), (train, val, test))
        },
        "last_claim_date": str(c.claim_date.max().date()),
        "test_rows_from_seen_pets": int(test.pet_id.isin(train.pet_id).sum()),
        "test_pets_seen_in_training": len(set(test.pet_id) & set(train.pet_id)),
        "model": name,
        "cutoff": cut,
        "validation": comparison,
        "test": primary,
        "fixed_rf_090": fixed,
        "projection_assumptions": BASE,
        "projection": project(primary),
        "by_service": {
            s: metrics(g.y, g.score, cut) for s, g in test.groupby("service")
        },
    }
    return result, test


def write_json(path, value):
    path.write_text(
        json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )


def publish_replay(summary, test, directory):
    """Only synthetic rows from the test window can enter the browser bundle."""
    if (
        summary["dataset"] != "synthetic"
        or not test.id.str.fullmatch(r"SIM-A\d{5}").all()
        or not test.cohort.eq("manual").all()
        or not test.when.ge(TEST_START).all()
    ):
        raise ValueError("The simulator accepts synthetic holdout rows only")
    replay = {
        "source": "synthetic",
        "model": summary["model"],
        "cutoff": summary["cutoff"],
        "assumptions": BASE,
        "cases": [
            [
                row.id,
                str(row.when.date()),
                row.service,
                int(row.unit),
                float(row.score),
                int(row.y),
            ]
            for row in test.itertuples()
        ],
    }
    write_json(Path(directory) / "replay.json", replay)


if __name__ == "__main__":
    for kind in ["original", "synthetic"]:
        summary, test = run(kind)
        write_json(ROOT / "reports" / (kind + ".json"), summary)
        if kind == "synthetic":
            publish_replay(summary, test, ROOT / "docs")
        print(kind, summary["model"], summary["cutoff"], summary["test"])
