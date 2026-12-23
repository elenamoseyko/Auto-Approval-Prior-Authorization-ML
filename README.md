# Veterinary prior authorization with machine learning

[**Open the Prior Authorization Decision Simulator**](https://elenamoseyko.github.io/Auto-Approval-Prior-Authorization-ML/) · [Applied AI Lab](https://elenamoseyko.github.io/#prior-authorization) · [Analysis notebook](healthy_pets_prior_auth_model.ipynb) · [Excel data and definitions](data/README.md) · [Model governance](MODEL_GOVERNANCE.md)

**Which veterinary requests could bypass manual review, and would the time saved justify the risk?** This case study explores a second step after existing approval rules. The model can propose approval or send a request to a person. It cannot deny a request.

**Recommendation — keep decisions with reviewers.** On a later sample of 99 eligible requests, XGBoost proposed 17 approvals. Sixteen matched the recorded decision. One lab test did not. Under the example cost assumptions, 38.6 hours of released capacity per month would still leave a **$561 monthly shortfall**.

## Explore the decision

The [simulator](https://elenamoseyko.github.io/Auto-Approval-Prior-Authorization-ML/) uses **557 fictional veterinary requests** scored by a separately trained random forest. It opens with a comparison between the 89% cutoff chosen on validation data and an exploratory 90% cutoff on the same test sample.

| Threshold | Proposed approvals | Human review | False approvals | Precision | Estimated monthly net value |
| --- | ---: | ---: | ---: | ---: | ---: |
| [89% · validation choice](https://elenamoseyko.github.io/Auto-Approval-Prior-Authorization-ML/?threshold=89) | 103 | 454 | 6 | 94.2% | −$519 |
| [90% · exploratory](https://elenamoseyko.github.io/Auto-Approval-Prior-Authorization-ML/?threshold=90) | 91 | 466 | 4 | 95.6% | −$213 |

Choose **Inspect 12 changed requests** to see the ten matching approvals and two disagreements that move to review. Under the default assumptions, the higher threshold improves monthly net value by about $306. Both scenarios still cost more than manual review. Adjust the assumptions and download the comparison as a CSV. Exploring the test sample leaves the saved policy unchanged.

## Would you release this policy?

[Open monitoring at the 89% cutoff](https://elenamoseyko.github.io/Auto-Approval-Prior-Authorization-ML/?threshold=89#monitoring). Overall precision of 94.2% hides differences in the synthetic replay.

| Service | Recorded matches / proposals | Precision |
| --- | ---: | ---: |
| Wellness visit | 59 / 59 | 100% |
| Immunization | 31 / 34 | 91.2% |
| Lab panel | 7 / 10 | 70.0% |

Three other services had no proposals. Lab precision has a descriptive 95% interval of 39.7%–89.2%. Inspect the three disagreements, then select Wellness visit. Even 59 matches out of 59 leave the lower bound below 95%. The example moves from **No-Go** to **Pilot**. Simulate a stale feed to see the stop rule.

Follow **Data and performance drift** from June through August 19. The last month is partial. Monitoring compares service shares, score distributions and observed agreement against June at the same cutoff. The scenario controls leave the saved model unchanged. Download the monitoring CSV to audit the outcome. See [review rules and rollback](MODEL_GOVERNANCE.md#monitoring-in-the-synthetic-replay).

## What the original Excel files support

[PriorAuth.xlsx](data/original/PriorAuth.xlsx) contains 2,000 requests. [Claims.xlsx](data/original/Claims.xlsx) supplies 788 claims for historical features. The benchmark includes 480 requests with a documented reviewer, a final decision and no prior automatic approval. The excluded groups are 361 existing rule approvals, 76 pending cases and 1,083 final decisions with an unverified review path.

| Stage | Period | Eligible requests | Purpose |
| --- | --- | ---: | --- |
| Training | Aug 2023–Mar 2024 | 296 | Fit preprocessing and three candidate models |
| Validation | Apr–May 2024 | 85 | Select a model and threshold without using test labels |
| Test | Jun–Aug 2024 | 99 | Measure the locked policy on later submissions |

Each request can use only strictly earlier events for the same pet. Simultaneous records cannot contribute to each other's history. Dates of prior decisions and payments are unavailable, so outcome counts and paid amounts stay out of the model. Names, IDs and reviewer assignments are also excluded as predictors.

Logistic regression, random forest and XGBoost compete on validation coverage. A candidate needs at least 10 proposed approvals and 95% observed precision. These are illustrative selection criteria. XGBoost at 0.91 proposed the most qualifying approvals, with 29 matches out of 30. The same policy fell below 95% on the later sample.

| Evaluation | Proposed | Precision | Recall | Automation | False approvals | Human review |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Original case](reports/original.json) · XGBoost 0.91 | 17 / 99 | 94.1% | 27.1% | 17.2% | 1 | 82 |
| Original case · fixed random forest 0.90 | 10 / 99 | 100% | 16.9% | 10.1% | 0 | 89 |
| [Synthetic demo](reports/synthetic.json) · random forest 0.89 | 103 / 557 | 94.2% | 24.9% | 18.5% | 6 | 454 |

A false approval means a proposal disagreed with a recorded denial. The data cannot establish clinical appropriateness. Recall measures how many recorded approvals the policy captured. All other requests stay in the review queue.

### What happened to the former 98% precision claim?

The [earlier notebook](https://github.com/elenamoseyko/Auto-Approval-Prior-Authorization-ML/blob/a993890261d310018f7e6d8ab9a40f4bc8ce01d2/healthy_pets_prior_auth_model.ipynb) reported 44 matches out of 45 proposals at 0.90, or 97.8% rounded. It also used test labels to choose an F1 threshold. Different cohorts, a history calculation that crossed pet boundaries and inconsistent execution order limit comparability.

The fixed 0.90 check above uses the corrected pipeline. Its 10/10 result has a descriptive 95% Wilson interval of 72.2%–100%. The selected policy's interval is 73.0%–99.0%. Both intervals treat requests as independent even though pets recur. **The evidence is too limited to promise sustained 98% precision.**

## What would make automation worthwhile?

Assume 1,000 **eligible** monthly requests, 15 minutes per review, $48 per reviewer hour, a 10% audit sample and $900 in monthly operating costs. Compared with manual review of every eligible request, the original-case policy releases about $1,855 in monthly capacity after audits. At the observed disagreement rate, the break-even cost is **$94.50 per disagreement**.

| Assumed cost per disagreement | Estimated net monthly value |
| ---: | ---: |
| $50 | +$449 |
| $150 | −$561 |
| $300 | −$2,076 |

These projections rely on one observed disagreement and exclude implementation costs. Capacity becomes cash savings only if the team can realize it. A prospective pilot should first run in shadow mode and measure costs, audit burden and decision quality by service. See the [release decision and stop conditions](MODEL_GOVERNANCE.md).

## Reproduce the results

Use Python 3.12 and Node.js 20 or newer. From the repository root, in a fresh Python environment, run

```sh
python -m pip install -r requirements.txt
python -m src.evaluate
python -m unittest discover -s tests -v
node --test tests/*.mjs
python -m http.server 8000 --directory docs --bind 127.0.0.1
```

Open [localhost:8000](http://127.0.0.1:8000) for the simulator. The evaluator regenerates both JSON reports and the [synthetic replay](docs/replay.json). The notebook can also run from the repository root in a Jupyter-compatible editor. No credentials, external data services or JavaScript packages are needed.

[Feature engineering](src/features.py) · [Selection and economics](src/evaluate.py) · [Synthetic data generator](src/synthetic.py) · [Tests](tests/)
