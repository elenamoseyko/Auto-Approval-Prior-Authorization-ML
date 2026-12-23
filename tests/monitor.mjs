import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { monitor, interval, distance, monitoringCsv } from "../docs/monitor.js"
const { cases, assumptions } = JSON.parse(readFileSync(new URL("../docs/replay.json", import.meta.url)))

test("The 89% replay identifies sparse services and labels the partial month", () => {
  const q = monitor(cases, 0.89, assumptions)
  assert.equal(q.status, "No-Go")
  assert.equal(q.summary.tp, 97)
  assert.equal(q.summary.auto, 103)
  const labs = q.services.find((x) => x.label === "Lab panel")
  assert.equal(labs.auto, 10)
  assert.equal(labs.precision, 0.7)
  assert.equal(labs.ci[0].toFixed(3), "0.397")
  assert.equal(labs.ci[1].toFixed(3), "0.892")
  assert.deepEqual(
    q.periods.map((x) => [x.n, x.tp, x.auto]),
    [
      [240, 48, 49],
      [252, 41, 43],
      [65, 8, 11],
    ],
  )
  assert.equal(q.periods[2].supported, false)
  assert.ok(q.periods[2].inputAlert && q.periods[2].performanceAlert)
  assert.equal(q.periods[2].mix.toFixed(3), "0.170")
  assert.equal(q.periods[1].change.toFixed(3), "-0.026")
  assert.match(monitoringCsv(q), /Lab panel/)
})
test("High point estimates can still require a pilot. Stale input and serious incidents stop routing.", () => {
  const cohort = { scope: "Wellness visit" }
  const q = monitor(cases, 0.89, assumptions, cohort)
  assert.equal(q.status, "Pilot")
  assert.equal(q.summary.tp, 59)
  assert.equal(q.summary.precision, 1)
  assert.ok(q.summary.ci[0] < 0.95)
  const a = Array.from({ length: 180 }, (_, i) => [
    i,
    i < 90 ? "2024-06-01" : "2024-07-01",
    "Exam",
    1,
    0.99,
    1,
  ])
  assert.equal(monitor(a, 0.89, assumptions).status, "Go")
  for (const incident of ["feed", "incident"])
    assert.equal(monitor(a, 0.89, assumptions, { incident }).status, "No-Go")
  const skew = a.map((r, i) => (i < 90 ? r : [...r.slice(0, 2), "Another", 1, 0.99, 1]))
  assert.equal(monitor(skew, 0.89, assumptions).status, "No-Go")
  assert.equal(monitor(a, 0.89, null).status, "No-Go")
})
test("All cutoffs and services reconcile to the same totals, including empty proposal sets", () => {
  assert.equal(interval(0, 0), null)
  assert.throws(() => interval(2, 1))
  assert.equal(distance([1], [1, 1, 1], (x) => x) < 1e-9, true)
  for (let i = 40; i <= 100; i++) {
    const q = monitor(cases, i / 100, assumptions)
    for (const key of ["n", "tp", "fp", "auto"])
      for (const group of [q.periods, q.services])
        assert.equal(
          q.summary[key],
          group.reduce((n, s) => n + s[key], 0),
        )
    for (const row of q.services) {
      const single = monitor(cases, i / 100, assumptions, { scope: row.label })
      assert.equal(single.summary.tp, row.tp)
      assert.ok(!monitoringCsv(single).includes("NaN"))
      if (!row.auto) assert.equal(single.status, "No-Go")
    }
  }
})
