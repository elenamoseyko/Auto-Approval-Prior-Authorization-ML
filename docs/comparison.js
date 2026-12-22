import { delta } from "./model.js?v=2"

export function comparisonCsv({ model, cutoff, score, reference, m, baseline, costs, scenario, refScenario }) {
  const rows = [
    ["section", "metric", "selected", "reference"],
    ["replay", "data", "synthetic", "synthetic"],
    ["replay", "model", model, model],
    ["replay", "validation_cutoff", cutoff, cutoff],
    ["replay", "explored_cutoff", score / 100, reference / 100],
  ]
  for (const [name, a, b] of [
    ["test", m, baseline],
    ["assumption", costs, costs],
    ["monthly_USD_and_workload", scenario, refScenario],
  ]) {
    for (const [key, value] of Object.entries(a)) {
      rows.push([name, key, value ?? "undefined", b[key] ?? "undefined"])
    }
  }
  rows.push(["difference", "requests_changing_route", delta(m, baseline).changed, ""])
  rows.push(["difference", "net_monthly_value_USD", scenario.net - refScenario.net, ""])
  return rows.map(row => row.join(",")).join("\r\n") + "\r\n"
}
