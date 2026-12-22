# Veterinary case-study data

The original analysis loaded two Excel files. This repository keeps those inputs separate from the fictional workbooks used to build the simulator.

| Dataset | Workbook | Detail sheet | Rows | Role |
| --- | --- | --- | ---: | --- |
| Original | [PriorAuth.xlsx](original/PriorAuth.xlsx) | PriorAuth | 2,000 | Submitted requests and recorded decisions |
| Original | [Claims.xlsx](original/Claims.xlsx) | Claims | 788 | Previous claims by pet |
| Synthetic | [PriorAuth.xlsx](synthetic/PriorAuth.xlsx) | PriorAuth | 3,200 | Fictional requests generated with seed 7031 |
| Synthetic | [Claims.xlsx](synthetic/Claims.xlsx) | Claims | 1,450 | Independently generated claim events |

The original files retain their supplied workbook structure, including the extra summary sheet in PriorAuth.xlsx and reviewer names. The loader selects only the two named detail sheets. The original records do not enter the simulator. The [generator](../src/synthetic.py) creates fictional pets, providers, reviewers, services and outcomes without reading the original files. It uses service type and units to simulate different approval rates. The synthetic data illustrate the mechanics and cannot validate the original model.

## What counts as an input?

The two detail sheets also match their counterparts in the combined case-study workbook. The original notebook did not load that combined workbook, the separate data dictionary, wide-format tables, precomputed histories, denial analysis or reviewer summaries. Those files are unnecessary to reproduce this analysis. Features are computed directly from the two event tables.

## Field definitions

Column names below use the loader's lowercase form with spaces replaced by underscores. See [the loader and feature allowlist](../src/features.py).

| Request field | Interpretation and use |
| --- | --- |
| `id` | Unique request key. Used to check duplicates and identify fictional requests in the demo. |
| `pet_id` | Pet key. Restricts history to the same animal. Never scored as a feature. |
| `pet_name`, `provider_id` | Source descriptors. Excluded from the predictors. |
| `service`, `unit` | Requested service and positive integer quantity. Available at submission. |
| `submission_date` | Submission time and chronological split key. |
| `authstatus` | Approved or Denied provides the evaluation label. Pending has no label. |
| `auto_approved` | Indicates a prior automatic approval. These rows cannot enter the manual-review benchmark. |
| `clinical_reviewer` | Only the presence of a nonblank reviewer is used to identify the evaluation cohort. The identity never enters the model. |

| Claim field | Interpretation and use |
| --- | --- |
| `claim_id` | Unique claim key. Checked for duplicates. |
| `pet_id` | Pet key for linking prior events. No link to a particular authorization is assumed. |
| `claim_date` | Claim event date, used for ordering and recency. |
| `claim_type` | Service category, used to count prior claims of the same type. |
| `pet_name`, `provider_npi` | Source descriptors. Excluded. |
| `amount_paid` | Payment value. Excluded because the time it became known is unavailable. |

## Time and scope

For each submission at time *t*, count requests and claims from the same pet strictly before *t*. Include same-service counts, days since the last event of each type and claims in the preceding 90 days. A gap of −1 denotes no earlier event. A date tie contributes no history. All earlier **submissions** count, irrespective of their eventual status.

Neither pair supplies a decision timestamp. If a future source supplies `decision_date`, the audit code can count outcomes known before *t*. The model still excludes these counts. The latest claim in the original workbook is dated November 4, 2023. An empty recent-claims window can reflect missing coverage.

The original review path is unverified for 1,083 requests with a final status, no automatic flag and no documented reviewer. They are excluded from fitting and evaluation. Reviewer presence is a retrospective proxy. A real workflow would need a routing signal available at submission.

[Return to the project](../README.md) · [Governance and limitations](../MODEL_GOVERNANCE.md)
