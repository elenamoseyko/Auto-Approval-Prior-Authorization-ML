import { monitor, monitoringCsv, defaults } from "./monitor.js"
const $ = (id) => document.getElementById(id)
const pct = (v) => (v == null ? "—" : (100 * v).toFixed(1) + "%")
const change = (v) => (v == null ? "—" : (v > 0 ? "+" : "") + (100 * v).toFixed(1) + " pp")
const usd = (v) =>
  v == null
    ? "—"
    : v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
const bounds = (m) => (m.ci ? m.ci.map(pct).join(" – ") : "—")
function table(id, head, rows) {
  const root = $(id)
  root.replaceChildren()
  const header = root.createTHead().insertRow()
  for (const label of head) {
    const cell = document.createElement("th")
    cell.scope = "col"
    cell.textContent = label
    header.append(cell)
  }
  const body = root.createTBody()
  for (const values of rows) {
    const tr = body.insertRow()
    values.forEach((v, i) => {
      const c = tr.insertCell()
      c.dataset.label = head[i]
      if (v instanceof Node) c.append(v)
      else c.textContent = v
    })
  }
}
function pill(label, style) {
  const span = document.createElement("span")
  span.textContent = label
  span.className = "status " + style
  return span
}
export function connectReview(cases, current, inspect) {
  let q
  for (const name of [...new Set(cases.map((r) => r[2]))].sort()) $("scope").add(new Option(name, name))
  function reset() {
    for (const [k, v] of Object.entries(defaults)) $(k).value = v
  }
  function refresh() {
    const { cutoff, costs } = current()
    q = monitor(cases, cutoff, costs, {
      minimum: Number($("minimum").value),
      target: Number($("target").value),
      scope: $("scope").value,
      incident: $("incident").value,
    })
    const { status, summary: m } = q
    $("gate").replaceChildren(pill(status, status === "No-Go" ? "error" : status === "Go" ? "match" : ""))
    $("policyCaption").textContent =
      Math.round(cutoff * 100) +
      "% cutoff · " +
      m.auto +
      " proposals in " +
      m.n +
      " requests · " +
      pct(m.precision) +
      " precision · " +
      usd(q.value?.net) +
      " / mo"
    $("gateAction").textContent = {
      "No-Go": "Keep all decisions manual. Pause affected routing and investigate before a new evaluation.",
      Pilot: "Shadow evaluation only. Staff decide every case while evidence accumulates.",
      Go: "Eligible for a release review. Prospective validation and independent approval are still required.",
    }[status]
    $("why").replaceChildren(
      ...[...q.stops, ...q.gaps].map((text) => {
        const li = document.createElement("li")
        li.textContent = text
        return li
      }),
    )
    $("saveMonitor").disabled = !costs
    table(
      "byService",
      ["Service", "Requests", "Matches / proposed", "Precision", "95% interval", "Evidence", "Errors"],
      q.services.map((s) => {
        const a = document.createElement("button")
        a.className = "link"
        a.textContent = s.fp ? "Inspect " + s.fp : "0"
        a.disabled = !s.fp
        a.setAttribute("aria-label", "Inspect " + s.fp + " disagreements for " + s.label)
        a.onclick = () => inspect(s.label)
        return [
          s.label,
          s.n,
          s.tp + " / " + s.auto,
          pct(s.precision),
          bounds(s),
          pill(
            s.result,
            s.result === "Below target" ? "error" : s.result === "Meets criteria" ? "match" : "",
          ),
          a,
        ]
      }),
    )
    table(
      "byMonth",
      [
        "2024",
        "Requests",
        "Matched / proposed",
        "Precision",
        "95% interval",
        "Change",
        "Service mix",
        "Score mix",
        "Signal",
      ],
      q.periods.map((s, i) => {
        const signal = [s.inputAlert ? "Data" : "", s.performanceAlert ? "Performance" : ""]
          .filter(Boolean)
          .join(" + ")
        return [
          s.partial ? "Aug 1–19" : s.label === "2024-06" ? "June" : "July",
          s.n,
          s.tp + " / " + s.auto,
          pct(s.precision),
          bounds(s),
          change(s.change),
          pct(s.mix),
          pct(s.scores),
          pill(
            !i
              ? "Reference"
              : signal
                ? (s.supported ? "Pause · " : "Check · ") + signal
                : s.supported
                  ? "Within limits"
                  : "Limited data",
            signal ? "error" : s.supported && i ? "match" : "",
          ),
        ]
      }),
    )
  }
  for (const k of Object.keys(defaults)) $(k).onchange = refresh
  $("saveMonitor").onclick = () => {
    if (!q.value) return
    const a = document.createElement("a")
    a.href = URL.createObjectURL(new Blob([monitoringCsv(q)], { type: "text/csv;charset=utf-8" }))
    a.download = "veterinary-monitoring.csv"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  return { reset, refresh }
}
