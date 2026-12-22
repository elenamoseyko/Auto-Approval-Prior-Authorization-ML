"""Independent veterinary examples. No input files, fitted parameters or source rows."""

import math
import random
from datetime import date, timedelta

import pandas as pd

SEED = 7031
SERVICES = [
    "Wellness visit",
    "Imaging",
    "Immunization",
    "Dental care",
    "Surgery",
    "Lab panel",
]


def examples(seed=SEED):
    rng = random.Random(seed)
    start = date(2023, 8, 20)
    pets = [f"SIM-P{i:04}" for i in range(1, 451)]
    providers = [f"SIM-V{i:02}" for i in range(1, 28)]
    authors, claims = [], []
    for i in range(1450):
        pet = rng.choice(pets)
        claims.append(
            [
                pet,
                rng.choice(providers),
                f"SIM-C{i:05}",
                rng.choice(SERVICES),
                round(rng.uniform(35, 900), 2),
                pet,
                (start + timedelta(days=rng.randrange(-630, 366))).isoformat(),
            ]
        )
    for i in range(3200):
        pet = rng.choice(pets)
        day = rng.randrange(366)
        service = rng.randrange(6)
        units = rng.choices([1, 2, 3, 4], [63, 19, 12, 6])[0]
        auto = service == 0 and units == 1 and rng.random() < 0.32
        waiting = not auto and day >= 347 and rng.random() < 0.65
        # Arbitrary simulation assumptions. An outcome is drawn before it is hidden for pending rows.
        logit = [3.95, 0.45, 2.6, 0.8, 0.1, 2.05][service] - 0.94 * (units - 1)
        approved = auto or rng.random() < 1 / (1 + math.exp(-logit))
        status = "Pending" if waiting else "Approved" if approved else "Denied"
        reviewer = None if auto or waiting else f"SIM-R{rng.randrange(1, 36):02}"
        authors.append(
            [
                f"SIM-A{i:05}",
                pet,
                SERVICES[service],
                (start + timedelta(days=day)).isoformat(),
                rng.choice(providers),
                units,
                status,
                auto,
                reviewer,
                pet,
            ]
        )
    return {
        "PriorAuth": pd.DataFrame(
            authors,
            columns=[
                "id",
                "pet_name",
                "service",
                "submission_date",
                "provider_id",
                "unit",
                "authstatus",
                "auto_approved",
                "clinical_reviewer",
                "pet_id",
            ],
        ),
        "Claims": pd.DataFrame(
            claims,
            columns=[
                "Pet_Name",
                "Provider NPI",
                "Claim ID",
                "Claim Type",
                "Amount Paid",
                "Pet Id",
                "Claim Date",
            ],
        ),
    }


if __name__ == "__main__":
    import json

    print(
        json.dumps(
            {
                k: [v.columns.tolist(), *v.where(v.notna(), None).values.tolist()]
                for k, v in examples().items()
            }
        )
    )
