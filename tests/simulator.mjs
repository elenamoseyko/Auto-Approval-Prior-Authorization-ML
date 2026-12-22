import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { route, evaluate, project, changed, delta, initialThreshold } from "../docs/model.js"
import { comparisonCsv } from "../docs/comparison.js"

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"))
const data = load("../docs/replay.json")
const r = load("../reports/synthetic.json")
const m = evaluate(data.cases, data.cutoff)

test("Only the complete, fictional holdout is shipped", () => {
  assert.equal(data.source, "synthetic")
  assert.equal(data.model, r.model)
  assert.equal(data.cutoff, r.cutoff)
  assert.equal(new Set(data.cases.map((row) => row[0])).size, r.test.n)
  for (const [id, date, , units, score, label] of data.cases) {
    assert.match(id, /^SIM-A\d{5}$/)
    assert.ok(date >= r.split.test.first && date <= r.split.test.last && units > 0)
    assert.ok(score >= 0 && score <= 1 && (label === 0 || label === 1))
  }
})

test("Validation choice and default economics agree with Python", () => {
  for (const key of Object.keys(m)) assert.equal(m[key], r.test[key], key)
  const calc = project(m, data.assumptions)
  for (const [key, v] of Object.entries(r.projection)) assert.ok(Math.abs(calc[key] - v) < 1e-9, key)
  assert.ok(Math.abs(project(m, { ...data.assumptions, errorCost: calc.breakEven }).net) < 1e-9)
})

test("The cutoff is inclusive. Below it, both outcomes go to human review", () => {
  const rows = [
    ["1", "", "", 1, 0.9, 1],
    ["2", "", "", 1, 0.9, 0],
    ["3", "", "", 1, 0.89, 1],
    ["4", "", "", 1, 0.89, 0],
  ]
  assert.deepEqual(
    rows.map((row) => route(row, 0.9)),
    ["match", "error", "review", "review"],
  )
  assert.deepEqual(evaluate(rows, 0.9), {
    n: 4,
    tp: 1,
    fp: 1,
    positives: 2,
    auto: 2,
    manual: 2,
    automation: 0.5,
    precision: 0.5,
    recall: 0.5,
  })
  const none = evaluate(rows, 1)
  assert.equal(none.precision, null)
  assert.equal(project(none, data.assumptions).breakEven, null)
  assert.equal(project(none, data.assumptions).net, -data.assumptions.monthlyCost)
})

test("Every threshold balances the workload and higher cutoffs never increase approvals", () => {
  let before = m.n
  for (let i = 40; i <= 100; i++) {
    const q = evaluate(data.cases, i / 100)
    assert.ok(q.auto <= before)
    assert.equal(q.auto + q.manual, q.n)
    assert.equal(q.tp + q.fp, q.auto)
    before = q.auto
  }
})

test("Zero volume, full audit and invalid input", () => {
  assert.equal(project(m, { ...data.assumptions, audit: 100 }).hours, 0)
  assert.equal(project(m, { ...data.assumptions, volume: 0 }).breakEven, null)
  assert.throws(() => project(m, { ...data.assumptions, audit: 101 }))
  assert.throws(() => project(m, { ...data.assumptions, minutes: -1 }))
  assert.throws(() => evaluate([], 0.5))
  assert.throws(() => evaluate(data.cases, NaN))
})

test("Lab links accept whole percentages from 40 through 100 only", () => {
  for (let i = 40; i <= 100; i++) assert.equal(initialThreshold(String(i)), i)
  for (const value of [null, "", "39", "101", "89.5", "0.89", "100%", "089", "8e1"]) {
    assert.equal(initialThreshold(value), 90)
  }
})

test("The opening comparison inspects the same twelve requests in both directions", () => {
  const selected = evaluate(data.cases, 0.90)
  const differences = data.cases.filter(row => changed(row, 0.90, data.cutoff))
  assert.equal(differences.length, 12)
  assert.equal(differences.filter(row => !row[5]).length, 2)
  assert.ok(differences.every(row => row[4] >= 0.89 && row[4] < 0.90))
  assert.deepEqual(differences, data.cases.filter(row => changed(row, data.cutoff, 0.90)))
  assert.deepEqual(delta(selected, m), { manual: 12, disagreements: -2, changed: 12 })
  assert.deepEqual(delta(m, selected), { manual: -12, disagreements: 2, changed: 12 })
  assert.deepEqual([selected.auto, selected.manual, selected.tp, selected.fp], [91, 466, 87, 4])
  const scenario = project(selected, data.assumptions)
  assert.equal(Math.round(scenario.net), -213)
  assert.equal(Math.round(scenario.net - project(m, data.assumptions).net), 306)
})

test("The count of changed routes always agrees with the request explorer", () => {
  const cutoffs = Array.from({ length: 61 }, (_, i) => (i + 40) / 100)
  const metrics = cutoffs.map(c => evaluate(data.cases, c))
  for (const [i, a] of cutoffs.entries()) {
    for (const [j, b] of cutoffs.entries()) {
      const d = delta(metrics[i], metrics[j])
      const rows = data.cases.filter(row => changed(row, a, b))
      assert.equal(d.changed, rows.length)
      assert.equal(Math.abs(d.disagreements), rows.filter(row => !row[5]).length)
    }
  }
})

test("The CSV compares both scenarios with identical inputs and handles zero proposals", () => {
  const costs = { ...data.assumptions, hourly: 32.5 }
  const refScenario = project(m, costs)
  for (const score of [90, 100]) {
    const selected = evaluate(data.cases, score / 100)
    const scenario = project(selected, costs)
    const csv = comparisonCsv({
      model: data.model, cutoff: data.cutoff, score, reference: 89, m: selected,
      baseline: m, costs, scenario, refScenario,
    })
    const rows = csv.trim().split("\r\n").map(line => line.split(","))
    assert.ok(rows.every(row => row.length === 4))
    const values = (section, key) => rows.find(row => row[0] === section && row[1] === key).slice(2)
    assert.deepEqual(values("replay", "explored_cutoff"), [String(score / 100), "0.89"])
    assert.deepEqual(values("assumption", "hourly"), ["32.5", "32.5"])
    assert.deepEqual(values("test", "precision"), [score === 100 ? "undefined" : String(87 / 91), String(97 / 103)])
    assert.deepEqual(values("difference", "requests_changing_route"), [score === 100 ? "103" : "12", ""])
    assert.equal(Number(values("difference", "net_monthly_value_USD")[0]), scenario.net - refScenario.net)
  }
})
