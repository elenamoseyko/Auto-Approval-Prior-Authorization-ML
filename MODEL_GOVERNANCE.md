# Model governance | Veterinary prior authorization

**Decision — keep human review in place.** The retrospective study supports a prospective shadow evaluation only. In shadow mode reviewers make every decision independently. Scores are logged for later comparison and cannot change a case. The controls below describe a proposed pilot. This repository contains no live decision service.

[Original evaluation](reports/original.json) · [Executed notebook](healthy_pets_prior_auth_model.ipynb) · [Synthetic simulator](https://elenamoseyko.github.io/Auto-Approval-Prior-Authorization-ML/)

## Intended decision and limitations

The model estimates agreement with a recorded approval for veterinary services after existing automatic rules have run. A high score can flag a possible approval. Every other request remains with a reviewer. The model has no authority to deny, delay or determine medical necessity. It has not been evaluated for human health care or other payer populations.

| Control | Evidence in this case | Requirement before use |
| --- | --- | --- |
| Eligible population | 480 of 2,000 requests have a final label, a reviewer and no automatic flag. Another 1,083 final labels lack a documented path. | Verify routing before scoring. Reconcile missing paths with operations and measure selection bias. |
| Event timing | History uses only earlier submissions and claims for the same pet. Payment and prior decision features are excluded. | Capture ingestion, routing and decision timestamps. Verify each label had matured at its training cutoff and reconstruct feature availability at scoring time. |
| Completeness | Claims end November 4, 2023. The test period starts June 1, 2024. | Restore and reconcile the claims feed. Missing or stale inputs must route to a reviewer. |
| Generalization | 87 of 99 test requests concern pets present in training. | Use a new time window, report first-time pets separately and estimate uncertainty by resampling pets. |
| Service mix | 15 of 17 proposals were check-ups. One of two proposed lab tests disagreed with the observed decision. | Review exceptions by service and provider with a veterinary lead. Keep unassessed services manual. |
| Label quality | Recorded approvals may reflect inconsistent historical practice. | Independently adjudicate disagreements and a random sample of matches. Include manual cases to detect missed eligible requests. |

## How the operating point was chosen

Fit each preprocessing pipeline and model through March 31, 2024. Scan score cutoffs from 0.40 to 1.00 in 0.01 increments only on April–May validation data. Require 10 or more proposals and observed precision of at least 95%. Maximize proposals, then precision. Within the same model, choose the higher cutoff on a tie. Across models, prefer lower Brier loss when coverage and precision tie. If no model qualifies, propose no approvals.

| Validation candidate | Score cutoff | Matches / proposals | Precision | Share of 85 requests |
| --- | ---: | ---: | ---: | ---: |
| Logistic regression | 0.91 | 20 / 21 | 95.2% | 24.7% |
| Random forest | 0.86 | 24 / 25 | 96.0% | 29.4% |
| XGBoost | 0.91 | 29 / 30 | 96.7% | 35.3% |

Freeze the selected XGBoost model and cutoff before testing. On June 1–August 19 the model proposed 17 of 99 cases, agreeing on 16. Precision was 94.1%, below the exploratory selection target. A descriptive 95% Wilson interval spans 73.0%–99.0%. With repeated pets, row-level intervals can overstate certainty. The score is a ranking signal. A score of 0.91 has no established interpretation as a 91% probability.

| Recorded outcome | Proposed approval | Human review | Total |
| --- | ---: | ---: | ---: |
| Approved | 16 | 43 | 59 |
| Denied | 1 | 39 | 40 |
| Total | 17 | 82 | 99 |

An observed disagreement measures risk relative to historical practice. It does not establish harm. Even the fixed random forest comparison at 0.90 has just ten proposals. Never choose a new policy from this test period. Any change requires new validation and a fresh holdout.

## Business criteria

Use the eligible queue as the denominator. If *V* is eligible monthly volume, *a* the proposed share, *f* the number of disagreements divided by all eligible cases and *q* the audit fraction, then

- Hours freed = *V* × *a* × (1 − *q*) × review minutes ÷ 60.
- Monthly capacity value = hours freed × loaded reviewer cost per hour.
- Net monthly value = capacity value − *V* × *f* × cost per disagreement − fixed monthly operating cost.
- Break-even cost per disagreement = (capacity value − fixed cost) ÷ (*V* × *f*) when the denominator is positive and capacity covers fixed costs.

The [original scenario](reports/original.json) values 38.6 hours at $1,855 per month, subtracts $1,515 for projected disagreements and $900 in fixed costs, leaving approximately −$561. Figures are rounded separately. An audit takes a full slot, with no assumed reduction in losses. Validate actual cost of rework, payment exposure, capacity utilization and one-time implementation expenses before funding a rollout. Shadow evaluation itself saves no review hours.

## Monitoring in the synthetic replay

The [interactive screen](https://elenamoseyko.github.io/Auto-Approval-Prior-Authorization-ML/?threshold=89#monitoring) illustrates a release review for the separate synthetic random forest. The original XGBoost study remains restricted to shadow evaluation. No scenario grants production authority.

- The monitor compares each later month with June using the selected cutoff. Data drift is total variation, half the sum of absolute share differences, computed separately over service labels and five equal score bins. The final bin includes 1. Performance drift is the difference in precision, in percentage points. Missing precision stays blank.
- Illustrative alert thresholds are 15% total variation in either distribution and a drop of 10 percentage points in precision. Require complete months and at least the selected number of proposals in both. Provisional alerts prompt investigation. August 1–19 is partial. Small samples, repeated pets and selection effects can distort estimates. These are screening rules, with no claim of statistical significance.
- At the validation choice, June matched 48 of 49 proposals. July matched 41 of 43. Partial August matched 8 of 11 and service mix shifted by 17.0%. Check missing records and label maturity before attributing the change to model degradation.
- **No-Go** blocks a policy for incidents, no proposals, an active service below target, nonpositive or unknown projected value or a supported drift alert. Other services stay manual when they have no proposals. Single-service economics use that service's fraction of eligible volume and the entire fixed cost.
- **Pilot** limits work to shadow comparisons when evidence is insufficient. **Go** allows a readiness discussion only after every active service has enough proposals and a 95% Wilson lower bound at target, at least one supported monthly comparison exists and no alerts remain. Require fresh prospective evidence, independent review and approval under the controls below. Never tune production thresholds against this replay.

## Proposed pilot controls and ownership

| Owner | Review and cadence | Escalation |
| --- | --- | --- |
| Operations and data engineering | Check schema, missing entries, duplicate keys, unknown services, feed freshness and queue volume on every batch. Reconcile counts daily. | Send affected cases to people. Suspend scoring for a broken feed or logging failure. |
| Veterinary review lead | During shadow evaluation compare every proposal with an independent decision. Review disagreements and severity weekly, including overrides, appeals and possible delayed care. | Escalate a potentially serious discrepancy immediately. Pause the affected service until adjudicated. |
| Model risk and data science | Weekly after labels mature, track precision with intervals, recall, false approvals per 1,000, automation and score distributions. Compare by service, provider, history depth and first-time versus returning pets. | Investigate mix shifts and subgroup gaps. With insufficient support, continue manual review. Never lower the cutoff automatically. |
| Finance and operations | Monthly, check actual review time, workload, audit effort, realized costs and service levels against a manual baseline. | Revisit scope if net value is negative or delays grow. |
| Product owner, veterinary lead and independent risk reviewer | Before any live change, sign off on eligibility, service exclusions, a risk tolerance, sample size, minimum precision bound, costs and rollback rehearsal. | No sign-off means no production change. |

**Release gate.** Set acceptable error severity and statistical criteria before prospective data collection. Require a new time period, reliable timestamps, adequate evidence in each eligible service, a demonstrated advantage over the existing rules and a positive business case under plausible costs. A 95% observed validation rate alone cannot authorize this change. The current benchmark fails the evidence and economics checks.

**Audit and rollback.** In a controlled environment, log a pseudonymous request key, timestamps, data and code versions, feature snapshot, model version, score, cutoff, route, human disposition, override reason and subsequent adjudication. Restrict access, define retention and keep new case logs out of this public repository. On a serious incident, breached limit or broken feed, disable model routing, return open requests to the manual queue, review affected decisions and preserve a versioned incident record. Resume only after independent retesting and approval.

**Reproducibility.** Record the commit, dependency versions, input checksums, seeds, split dates and validation decision with each evaluation. The [tests](tests/) guard against cross-pet history, same-time events, missing decision times, invalid input, threshold edge cases and publication of original records in the synthetic replay. The simulator is a separate browser-only experiment.

[Project overview](README.md) · [Data dictionary](data/README.md)
