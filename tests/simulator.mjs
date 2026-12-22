import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { route, evaluate, project } from "../docs/model.js"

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
