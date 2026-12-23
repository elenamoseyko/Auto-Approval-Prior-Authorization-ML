import { evaluate, project, route, changed, delta, initialThreshold } from "./model.js?v=2"
import { connectReview } from "./review.js"
import { comparisonCsv } from "./comparison.js"

const $ = id => document.getElementById(id)
const put = (id, text) => { $(id).textContent = text }
const format = v => v.toLocaleString("en-US", { maximumFractionDigits: 1 })
const pct = v => v == null ? "—" : (v * 100).toFixed(1) + "%"
// Show extra digits only if rounding would move a score across a whole-percent cutoff.
const scoreLabel = value => {
  const percent = value * 100
  const rounded = percent.toFixed(2)
  return (Math.floor(Number(rounded)) > Math.floor(percent) ? Number(percent.toFixed(6)) : rounded) + "%"
}
const dollars = (v, digits = 0) =>
  (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toLocaleString("en-US", {
    style: "currency", currency: "USD",
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  })
const el = (tag, text) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}
const changeLabel = (d, noun) => {
  const count = Math.abs(d)
  if (!count) return "the same number of " + noun + "s"
  return count + (d > 0 ? " more " : " fewer ") + noun + (count === 1 ? "" : "s")
}

function run(data) {
  if (data.source !== "synthetic" || !data.cases.length ||
      !data.cases.every(r => /^SIM-A\d{5}$/.test(r[0]) && r[4] >= 0 && r[4] <= 1 && [0, 1].includes(r[5])) ||
      !(data.cutoff >= 0.4 && data.cutoff <= 1)) {
    throw new Error("Expected a synthetic sample and a validation threshold")
  }
  const { cases, cutoff, model, assumptions } = data
  const grid = Array.from({ length: 61 }, (_, i) => evaluate(cases, (i + 40) / 100))
  const base = Math.round(cutoff * 100)
  const labels = { all: "All", review: "Human review", error: "False approvals", match: "Matches", changed: "Changed routes" }
  const states = { review: "Human review", error: "False approval", match: "Matched approval" }
  const pageSize = 6
  let score, reference, m, baseline, scenario, refScenario, costs
  let filter = "review", page = 0

  put("sample", cases.length + " synthetic requests · " + model)
  put("method", "A random forest scored " + cases.length +
    " fictional veterinary requests from June through August 2024. The " + base +
    "% cutoff was selected on April and May validation data to maximize automation with at least 95% observed precision and 10 proposed approvals. Performance on later requests can differ.")

  function chart() {
    const box = $("chart"), w = box.clientWidth, h = box.clientHeight
    if (!w || !h) return
    const x = i => 44 + ((w - 68) * i) / 60
    const y = f => 13 + (h - 43) * (1 - f)
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    function add(tag, attrs, words) {
      const item = document.createElementNS(svg.namespaceURI, tag)
      for (const [key, v] of Object.entries(attrs)) item.setAttribute(key, v)
      if (words != null) item.textContent = words
      svg.append(item)
    }
    svg.setAttribute("role", "img")
    svg.setAttribute("aria-label", "Cutoffs from 40 to 100 percent. At " + score +
      "%, automation is " + pct(m.automation) + " and precision is " +
      (m.precision == null ? "undefined" : pct(m.precision)) + ". Use the threshold slider to explore.")
    svg.setAttribute("viewBox", "0 0 " + w + " " + h)
    const at = x(score - 40)
    for (const f of [0, .25, .5, .75, 1]) {
      add("line", { x1: x(0), y1: y(f), x2: x(60), y2: y(f), stroke: "#e6dfdf" })
      add("text", { x: x(0) - 8, y: y(f) + 4, "text-anchor": "end" }, f * 100 + "%")
    }
    for (let i = 0; i <= 60; i += w < 440 ? 20 : 10) {
      if (Math.abs(x(i) - at) > 42)
        add("text", { x: x(i), y: h - 5, "text-anchor": "middle" }, i + 40 + "%")
    }
    add("line", { x1: at, y1: y(1) - 6, x2: at, y2: y(0) + 4, stroke: "#9a7446", "stroke-dasharray": "4 3" })
    add("text", { class: "mark", x: at, y: h - 5, "text-anchor": "middle" }, score + "%")
    for (const [key, color] of [["automation", "#563b58"], ["precision", "#146b61"]]) {
      let path = "", start = true
      grid.forEach((point, i) => {
        if (point[key] == null) { start = true; return }
        path += (start ? "M" : "L") + x(i) + " " + y(point[key]) + " "
        start = false
      })
      if (key === "automation") {
        add("path", { d: path + "L" + x(60) + " " + y(0) + "H" + x(0) + "Z", fill: "#f0e9ef", opacity: ".68" })
      }
      add("path", { d: path, stroke: color, "stroke-width": 2.7, fill: "none", "stroke-linejoin": "round" })
      if (m[key] != null)
        add("circle", { cx: at, cy: y(m[key]), r: 5.5, fill: color, stroke: "#fff", "stroke-width": 2 })
    }
    svg.onclick = e => {
      const offset = (e.clientX - svg.getBoundingClientRect().left - x(0)) / (w - 68)
      update(40 + Math.max(0, Math.min(60, Math.round(offset * 60))))
    }
    box.replaceChildren(svg)
  }

  function explain() {
    const d = delta(m, baseline)
    let text
    if (score === reference) text = "Choose a different threshold to compare two scenarios."
    else if (!d.changed) text = "Both thresholds route all requests the same way."
    else {
      text = "Moving from " + reference + "% to " + score + "% means " +
        changeLabel(d.manual, "manual review") + " and " + changeLabel(d.disagreements, "false approval") +
        " in this sample."
      if (scenario) {
        const change = scenario.net - refScenario.net
        if (Math.abs(change) >= 0.5)
          text += " Monthly net value " + (change > 0 ? "rises" : "falls") + " by " + dollars(Math.abs(change)) + "."
      }
    }
    put("tradeoff", text)
    $("inspectChanges").disabled = !d.changed
    put("inspectChanges", d.changed ? "Inspect " + d.changed + " changed " + (d.changed === 1 ? "request" : "requests") : "No changes")
  }

  const review = connectReview(cases, () => ({cutoff:score/100, costs:scenario ? costs : null}), name => inspect("error",name))

  function impact() {
    const keys = Object.keys(assumptions)
    const bad = keys.find(key => !$(key).validity.valid)
    $("export").disabled = Boolean(bad)
    put("costCutoff", "at " + score + "%")
    if (bad) {
      scenario = refScenario = null
      for (const k of ["net", "capacity", "exposure", "run", "hours", "netSummary", "capacitySummary", "refNet"]) put(k, "—")
      put("breakEven", $(bad).labels[0].textContent.trim() + " — " + $(bad).validationMessage)
      review.refresh()
      explain()
      return
    }
    costs = Object.fromEntries(keys.map(key => [key, $(key).valueAsNumber]))
    scenario = project(m, costs)
    refScenario = project(baseline, costs)
    const p = scenario
    put("net", dollars(p.net))
    put("netSummary", dollars(p.net))
    put("refNet", dollars(refScenario.net))
    $("net").className = $("netSummary").className = p.net < 0 ? "loss" : "gain"
    put("capacitySummary", format(p.hours) + " h freed")
    put("hours", format(p.hours) + " reviewer hours freed per month")
    put("capacity", dollars(p.capacity_value))
    put("exposure", dollars(-p.error_allowance))
    put("run", dollars(-costs.monthlyCost))
    let msg
    if (p.capacity_value < costs.monthlyCost)
      msg = "Time freed is worth less than the operating cost even if disagreements cost $0."
    else if (p.breakEven == null)
      msg = "No projected false approvals here, so a per-error break-even cost is undefined."
    else
      msg = "Break-even cost per false approval is " + dollars(Number(p.breakEven.toPrecision(14)), 2) + "."
    put("breakEven", format(p.manual) + " manual reviews and " + format(p.audits) + " audits per month. " + msg)
    review.refresh()
    explain()
  }

  function show() {
    const service = $("service").value
    const filtered = cases.filter(row => (service === "all" || row[2] === service) &&
      (filter === "all" || (filter === "changed" ? changed(row, score / 100, reference / 100) : route(row, score / 100) === filter)))
    const n = filtered.length, first = page * pageSize, last = Math.min(first + pageSize, n)
    put("count", n + " of " + cases.length + " requests")
    for (const b of $("filters").children) b.setAttribute("aria-pressed", b.value === filter)
    $("prev").disabled = first === 0
    $("next").disabled = last >= n
    put("page", n ? first + 1 + "–" + last + " of " + n : "No matches")
    if (!n) {
      $("rows").replaceChildren(el("p", "No requests match these filters at the selected thresholds."))
      return
    }
    const headers = ["Request", "Submitted", "Service", "Units", "Score", "Recorded", reference + "% reference", score + "% selected"]
    const table = el("table"), head = table.createTHead().insertRow(), body = table.createTBody()
    table.setAttribute("aria-label", "Synthetic prior authorization requests")
    for (const field of headers) {
      const th = el("th", field)
      th.scope = "col"
      head.append(th)
    }
    for (const row of filtered.slice(first, last)) {
      const tr = body.insertRow(), selected = route(row, score / 100), prior = route(row, reference / 100)
      const values = [...row.slice(0, 4), scoreLabel(row[4]), row[5] ? "Approved" : "Denied",
        states[prior], states[selected]]
      values.forEach((v, i) => {
        const td = tr.insertCell()
        td.dataset.label = headers[i]
        const span = el("span", v)
        if (i === 4) span.title = Number((row[4] * 100).toFixed(6)) + "%"
        if (i >= 6) span.className = "status " + (i === 6 ? prior : selected)
        td.append(span)
      })
    }
    $("rows").replaceChildren(table)
  }

  function update(value) {
    score = value
    reference = Number($("reference").value)
    m = grid[score - 40]
    baseline = grid[reference - 40]
    $("threshold").value = score
    $("threshold").setAttribute("aria-valuetext", score + " percent")
    $("threshold").style.setProperty("--progress", ((score - 40) / 60) * 100 + "%")
    put("score", score + "%")
    put("policyName", score === base ? "Selected on validation" : "Exploratory scenario")
    for (const b of $("presets").children) b.setAttribute("aria-pressed", Number(b.value) === score)
    put("currentCutoff", score + "%")
    put("refCutoff", reference + "%")
    $("swap").disabled = score === reference
    put("auto", pct(m.automation))
    put("autoDetail", m.auto + " of " + m.n + " requests")
    put("precision", pct(m.precision))
    put("precisionDetail", m.auto ? m.tp + " of " + m.auto + " agreed" : "No proposals")
    put("recall", pct(m.recall))
    put("recallDetail", m.tp + " of " + m.positives + " approvals")
    put("false", m.fp)
    put("manual", m.manual)
    put("manualDetail", pct(m.manual / m.n) + " of requests")
    put("refAuto", pct(baseline.automation))
    put("refPrecision", pct(baseline.precision))
    put("refRecall", pct(baseline.recall))
    put("refFalse", baseline.fp)
    put("refManual", baseline.manual)
    $("inspect").disabled = !m.fp
    page = 0
    chart()
    impact()
    show()
  }

  function resetCosts() {
    for (const [key, value] of Object.entries(assumptions)) $(key).value = value
  }
  function reset(value = 90) {
    resetCosts()
    review.reset()
    filter = "review"
    $("service").value = "all"
    $("reference").value = value === base ? 90 : base
    update(value)
  }
  function inspect(nextFilter, service = "all") {
    filter = nextFilter
    page = 0
    $("service").value = service
    show()
    $("filters").querySelector("[aria-pressed=true]").focus({ preventScroll: true })
    $("queue").scrollIntoView()
  }
  for (let i = 40; i <= 100; i++) {
    $("reference").add(new Option(i + "%" + (i === base ? " · validation" : ""), i))
  }
  for (const v of [...new Set([70, base, 90, 95])].sort((a, b) => a - b)) {
    const b = el("button", v + "%" + (v === base ? " · validation" : ""))
    b.value = v
    b.onclick = () => update(v)
    $("presets").append(b)
  }
  for (const [value, name] of Object.entries(labels)) {
    const b = el("button", name)
    b.value = value
    b.onclick = () => { filter = value; page = 0; show() }
    $("filters").append(b)
  }
  $("service").add(new Option("All services", "all"))
  for (const name of [...new Set(cases.map(row => row[2]))].sort()) $("service").add(new Option(name, name))
  $("service").onchange = () => { page = 0; show() }
  $("threshold").oninput = () => update(Number($("threshold").value))
  $("reference").onchange = () => update(score)
  $("swap").onclick = () => { $("reference").value = score; update(reference) }
  $("reset").onclick = () => reset()
  $("defaults").onclick = () => { resetCosts(); impact() }
  $("prev").onclick = () => { page--; show() }
  $("next").onclick = () => { page++; show() }
  $("inspect").onclick = () => inspect("error")
  $("inspectChanges").onclick = () => inspect("changed")
  for (const key of Object.keys(assumptions)) $(key).oninput = impact
  $("export").onclick = () => {
    if (!scenario) return
    const csv = comparisonCsv({ model, cutoff, score, reference, m, baseline, costs, scenario, refScenario })
    const a = el("a")
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }))
    a.download = "veterinary-comparison-" + score + "-vs-" + reference + ".csv"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  $("loading").hidden = true
  $("ready").hidden = false
  reset(initialThreshold(new URLSearchParams(location.search).get("threshold")))
  if (location.hash === "#monitoring") $("monitoring").scrollIntoView()
  new ResizeObserver(chart).observe($("chart"))
}

fetch("./replay.json")
  .then(r => {
    if (!r.ok) throw new Error("Replay file unavailable")
    return r.json()
  })
  .then(run)
  .catch(err => {
    $("ready").hidden = true
    $("loading").hidden = false
    put("loading", "Unable to load the synthetic requests. Refresh the page or run the demo from a local HTTP server.")
    console.error(err)
  })
