import { evaluate, project } from "./model.js?v=2"

export const defaults = { minimum: 30, target: 95, scope: "all", incident: "none" }
export function interval(k, n) {
  if (!Number.isInteger(k) || !Number.isInteger(n) || k < 0 || k > n)
    throw RangeError("Invalid proposal counts")
  if (!n) return null
  const z = 1.959963984540054,
    p = k / n,
    factor = 1 + (z * z) / n
  const center = (p + (z * z) / (2 * n)) / factor
  const span = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / factor
  return [k === 0 ? 0 : center - span, k === n ? 1 : center + span]
}

// Total variation compares shares, allowing for different monthly queue sizes.
export function distance(a, b, key) {
  if (!a.length || !b.length) return null
  const differences = new Map()
  for (const [rows, sign] of [
    [a, 1],
    [b, -1],
  ])
    for (const r of rows) {
      const k = key(r)
      differences.set(k, (differences.get(k) ?? 0) + sign / rows.length)
    }
  return Math.min(1, Array.from(differences.values()).reduce((s, d) => s + Math.abs(d), 0) / 2)
}

function segment(rows, cutoff, g) {
  const m = evaluate(rows, cutoff)
  const ci = interval(m.tp, m.auto)
  const result = !m.auto
    ? "Manual"
    : m.precision < g.target / 100
      ? "Below target"
      : m.auto < g.minimum
        ? "Small sample"
        : ci[0] < g.target / 100
          ? "Uncertain"
          : "Meets criteria"
  return { ...m, ci, result }
}
const unique = (rows, key) => [...new Set(rows.map(key))].sort()
const service = (r) => r[2]
const month = (r) => r[1].slice(0, 7)
const scoreBin = (r) => Math.min(4, Math.floor(r[4] * 5))
export function monitor(cases, cutoff, costs, options = {}) {
  const g = { ...defaults, ...options }
  if (
    !Number.isInteger(g.minimum) ||
    g.minimum < 1 ||
    !(g.target > 0 && g.target <= 100) ||
    !["none", "feed", "incident"].includes(g.incident)
  )
    throw Error("Invalid review policy")
  const sample = cases.filter((r) => g.scope === "all" || service(r) === g.scope)
  if (!sample.length) throw Error("Missing service")
  const m = segment(sample, cutoff, g)
  const services = unique(sample, service).map((label) => ({
    label,
    ...segment(
      sample.filter((r) => service(r) === label),
      cutoff,
      g,
    ),
  }))
  const dates = unique(sample, month)
  const ref = sample.filter((r) => month(r) === dates[0])
  const refMetric = evaluate(ref, cutoff)
  const periods = dates.map((label, i) => {
    const rows = sample.filter((r) => month(r) === label)
    const metric = segment(rows, cutoff, g)
    const mix = i ? distance(ref, rows, service) : null
    const scores = i ? distance(ref, rows, scoreBin) : null
    const change = i && refMetric.auto && metric.auto ? metric.precision - refMetric.precision : null
    const partial = label === "2024-08"
    const supported = metric.auto >= g.minimum && refMetric.auto >= g.minimum && !partial
    const inputAlert = Math.max(mix ?? 0, scores ?? 0) >= 0.15 - 1e-10
    const performanceAlert = change != null && change <= -0.1 + 1e-10
    return { label, partial, ...metric, mix, scores, change, supported, inputAlert, performanceAlert }
  })
  const value = costs ? project(m, { ...costs, volume: (costs.volume * m.n) / cases.length }) : null
  const stops = [],
    gaps = []
  if (g.incident === "feed") stops.push("Feed integrity failed. Suspend scoring.")
  if (g.incident === "incident") stops.push("Serious discrepancy reported. Escalate for veterinary review.")
  if (!m.auto) stops.push("No proposals at this cutoff.")
  const failed = services.filter((x) => x.result === "Below target")
  if (failed.length)
    stops.push("Below the precision target in " + failed.map((x) => x.label).join(", ") + ".")
  if (!value) stops.push("Resolve the cost input error.")
  else if (value.net <= 0) stops.push("Projected monthly value is not positive.")
  if (periods.some((p) => p.supported && (p.inputAlert || p.performanceAlert)))
    stops.push("A supported month breached a drift trigger.")
  if (services.some((x) => x.auto && x.result !== "Meets criteria"))
    gaps.push("Every proposed service needs enough cases and a lower confidence bound at target.")
  if (!periods.slice(1).some((x) => x.supported))
    gaps.push("Two complete months need enough proposals for a comparison.")
  if (periods.some((x) => !x.supported && (x.inputAlert || x.performanceAlert)))
    gaps.push("Investigate provisional drift before expanding.")
  const status = stops.length ? "No-Go" : gaps.length ? "Pilot" : "Go"
  return { settings: g, cutoff, summary: m, services, periods, value, status, stops, gaps }
}

export function monitoringCsv(q) {
  const p = q.settings
  const rows = [
    ["Synthetic veterinary replay", "Value"],
    ["Status", q.status],
    ["Scope", p.scope],
    ["Threshold", q.cutoff],
    ["Target", p.target / 100],
    ["Minimum proposals", p.minimum],
    ["Incident", p.incident],
    ["Monthly value USD", q.value?.net],
    ...q.stops.map((x) => ["Stop", x]),
    ...q.gaps.map((x) => ["Evidence gap", x]),
    [],
    [
      "Group",
      "Requests",
      "Proposals",
      "Matched",
      "Errors",
      "Precision",
      "Lower 95%",
      "Upper 95%",
      "Service TV",
      "Score TV",
      "Precision change",
      "Partial month",
      "Screen",
    ],
  ]
  for (const s of [{ label: "Total", ...q.summary }, ...q.services, ...q.periods])
    rows.push([
      s.label,
      s.n,
      s.auto,
      s.tp,
      s.fp,
      s.precision,
      s.ci?.[0],
      s.ci?.[1],
      s.mix,
      s.scores,
      s.change,
      s.partial,
      s.result,
    ])
  const csv = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"'
  return rows.map((r) => r.map(csv).join(",")).join("\r\n") + "\r\n"
}
