"""Date-aware features for veterinary requests. All times use the workbook clock."""

from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
FEATURES = [
    "service",
    "unit",
    "num_prev_auths",
    "days_since_last_auth",
    "prev_same_service",
    "num_prev_claims",
    "days_since_last_claim",
    "claims_last_90d",
    "prev_same_claim_type",
]
STATUS = {"Approved", "Denied", "Pending"}


def read_tables(dataset):
    if dataset not in {"synthetic", "original"}:
        raise ValueError("Choose synthetic or original")
    directory = ROOT / "data" / dataset
    auth = pd.read_excel(directory / "PriorAuth.xlsx", sheet_name="PriorAuth")
    claims = pd.read_excel(directory / "Claims.xlsx", sheet_name="Claims")
    return prepare(auth, claims)


def prepare(auth, claims):
    auth, claims = auth.copy(), claims.copy()
    for data in (auth, claims):
        data.columns = data.columns.str.strip().str.lower().str.replace(" ", "_")
    for df, key, when, fields in [
        (
            auth,
            "id",
            "submission_date",
            ["service", "unit", "authstatus", "auto_approved"],
        ),
        (claims, "claim_id", "claim_date", ["claim_type"]),
    ]:
        df[when] = pd.to_datetime(df[when], errors="raise")
        if (
            df[[key, "pet_id", when, *fields]].isna().any().any()
            or not df[key].is_unique
        ):
            raise ValueError(f"Missing values or duplicate {key}")
        for col in [key, "pet_id"]:
            df[col] = df[col].astype(str).str.strip()
            if df[col].eq("").any():
                raise ValueError(f"Blank {col}")
        if not df[key].is_unique:
            raise ValueError(f"Duplicate {key}")
    auth["unit"] = pd.to_numeric(auth["unit"])
    if not (np.isfinite(auth.unit) & auth.unit.gt(0) & auth.unit.mod(1).eq(0)).all():
        raise ValueError("Units must be positive whole numbers")
    auth["authstatus"] = auth.authstatus.str.strip().str.title()
    if (
        not set(auth.authstatus).issubset(STATUS)
        or not auth.auto_approved.isin([True, False]).all()
    ):
        raise ValueError("Unknown status or rules flag")
    auth["auto_approved"] = auth.auto_approved.astype(bool)
    auth["reviewed"] = auth.clinical_reviewer.fillna("").astype(str).str.strip().ne("")
    for frame, kind in [(auth, "service"), (claims, "claim_type")]:
        frame[kind] = frame[kind].astype(str).str.strip()
        if frame[kind].eq("").any():
            raise ValueError("Blank service")
    if "decision_date" in auth:
        auth["decision_date"] = pd.to_datetime(auth["decision_date"], errors="raise")
        if auth.decision_date.lt(auth.submission_date).any():
            raise ValueError("Decision before request")
    return auth.reset_index(drop=True), claims.reset_index(drop=True)


def cohorts(a):
    """Assign one and only one role to each request."""
    return pd.Series(
        np.select(
            [a.auto_approved, a.authstatus.eq("Pending"), ~a.reviewed],
            ["existing rule", "pending", "unverified path"],
            default="manual",
        ),
        index=a.index,
    )


def _prior(events, submitted, date_col):
    """Number strictly before t, plus recency. Ties never see each other."""
    dates = np.sort(events[date_col].dropna().to_numpy(dtype="datetime64[ns]"))
    today = submitted.to_numpy(dtype="datetime64[ns]")
    counts = dates.searchsorted(today, side="left")
    gap = np.full(len(counts), -1, dtype=int)
    available = counts > 0
    gap[available] = (
        today[available] - dates[counts[available] - 1]
    ) // np.timedelta64(1, "D")
    recent = counts - dates.searchsorted(today - np.timedelta64(90, "D"), side="left")
    return counts, gap, recent


def build_features(auth, claims):
    """Group by pet before any history computation. Outcome counts are audit-only."""
    by_pet = dict(tuple(claims.groupby("pet_id")))
    parts = []
    for pet, pet_auth in auth.groupby("pet_id", sort=False):
        pet_claims = by_pet.get(pet, claims.iloc[:0])
        t = pet_auth.submission_date
        f = pet_auth[["service", "unit"]].copy()
        f["num_prev_auths"], f["days_since_last_auth"], _ = _prior(
            pet_auth, t, "submission_date"
        )
        f["num_prev_claims"], f["days_since_last_claim"], f["claims_last_90d"] = _prior(
            pet_claims, t, "claim_date"
        )
        for service, group in pet_auth.groupby("service"):
            f.loc[group.index, "prev_same_service"] = _prior(
                group, group.submission_date, "submission_date"
            )[0]
            matches = pet_claims[pet_claims.claim_type.eq(service)]
            f.loc[group.index, "prev_same_claim_type"] = _prior(
                matches, group.submission_date, "claim_date"
            )[0]
        # Without recorded decision times, the earlier outcome may still be unknown.
        for status in ("Approved", "Denied"):
            key = "num_prev_" + status.lower() + "_auths"
            known = pet_auth[pet_auth.authstatus.eq(status)]
            f[key] = (
                _prior(known, t, "decision_date")[0]
                if "decision_date" in known
                else pd.NA
            )
        parts.append(f)
    return pd.concat(parts).loc[auth.index]


def model_frame(auth, claims):
    f = build_features(auth, claims)
    # Explicit allowlist. Neither paths nor outcomes can enter the estimator.
    df = f[FEATURES].copy()
    df["when"] = auth.submission_date
    df["cohort"] = cohorts(auth)
    df["id"] = auth.id
    df["pet_id"] = auth.pet_id
    df["y"] = auth.authstatus.map({"Approved": 1, "Denied": 0})
    return df
