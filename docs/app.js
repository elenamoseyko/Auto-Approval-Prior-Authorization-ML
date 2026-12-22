import { evaluate, project, route } from "./model.js"

const $ = (id) => document.getElementById(id)
const put = (id, value) => {
  $(id).textContent = value
}
const pct = (v) => (v == null ? "—" : (v * 100).toFixed(1) + "%")
const dollars = (v, digits = 0) =>
  (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
const format = (v) => v.toLocaleString("en-US", { maximumFractionDigits: 1 })
const el = (name, text) => {
  const item = document.createElement(name)
  if (text !== undefined) item.textContent = text
  return item
}

function run(data) {
  if (
    data.source !== "synthetic" ||
    !data.cases.length ||
    !data.cases.every((r) => /^SIM-A\d{5}$/.test(r[0])) ||
    data.cutoff == null
  )
    throw new Error("Expected fictional cases and a validation policy")
  const { cases, cutoff, model, assumptions } = data
  const grid = Array.from({ length: 61 }, (_, i) => evaluate(cases, (i + 40) / 100))
  const base = Math.round(cutoff * 100)
  const labels = { all: "All", review: "Human review", error: "False approvals", match: "Matches" }
  const states = { review: "Human review", error: "False approval", match: "Matched approval" }
  const headers = ["Request", "Submitted", "Service", "Units", "Model score", "Recorded", "Simulated route"]
  const pageSize = 6
  let score = base,
    filter = "review",
    page = 0,
    m,
    scenario,
    costs
  put("sample", "· " + cases.length + " requests")
  put(
    "method",
    model +
      " scored " +
      cases.length +
      " fictional veterinary requests from June–August 2024. The " +
      base +
      "% cutoff was selected on April–May validation data to maximize automation with at least 95% observed precision and 10 proposals. This exploratory screen does not certify safety.",
  )
  function chart() {
    const box = $("chart"),
      w = box.clientWidth,
      h = box.clientHeight
    if (!w || !h) return
    const x = (i) => 39 + ((w - 60) * i) / 60,
      y = (f) => 14 + (h - 40) * (1 - f)
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    function add(tag, attrs, words) {
      const item = document.createElementNS(svg.namespaceURI, tag)
      for (const [key, v] of Object.entries(attrs)) item.setAttribute(key, v)
      if (words != null) item.textContent = words
      svg.append(item)
    }
    svg.setAttribute("role", "img")
    svg.setAttribute(
      "aria-label",
      "Thresholds from 40 to 100 percent. At " +
        score +
        "%, automation is " +
        pct(m.automation) +
        " and precision is " +
        (m.precision == null ? "undefined" : pct(m.precision)) +
        ". Adjust the slider to compare.",
    )
    svg.setAttribute("viewBox", "0 0 " + w + " " + h)
    for (const v of [0, 0.25, 0.5, 0.75, 1]) {
      add("line", { x1: x(0), y1: y(v), x2: x(60), y2: y(v), stroke: "#dfe9eb" })
      add("text", { x: x(0) - 7, y: y(v) + 4, "text-anchor": "end" }, v * 100 + "%")
    }
    for (let i = 0; i <= 60; i += w < 440 ? 20 : 10) {
      if (Math.abs(x(i) - x(score - 40)) > 35)
        add("text", { x: x(i), y: h - 4, "text-anchor": "middle" }, i + 40 + "%")
    }
    const at = x(score - 40)
    add("line", { x1: at, y1: y(1) - 6, x2: at, y2: y(0) + 4, stroke: "#476579", "stroke-dasharray": "4 3" })
    add("text", { class: "mark", x: at, y: h - 4, "text-anchor": "middle" }, score + "%")
    for (const [key, color] of [
      ["automation", "#00766a"],
      ["precision", "#3c61b3"],
    ]) {
      let path = "",
        start = true
      grid.forEach((p, i) => {
        if (p[key] == null) {
          start = true
          return
        }
        path += (start ? "M" : "L") + x(i) + " " + y(p[key]) + " "
        start = false
      })
      add("path", { d: path, stroke: color, "stroke-width": 3, fill: "none", "stroke-linejoin": "round" })
      if (m[key] != null)
        add("circle", { cx: at, cy: y(m[key]), r: 5.4, fill: color, stroke: "#fff", "stroke-width": 2 })
    }
    svg.onclick = (event) => {
      const i = Math.round(((event.clientX - svg.getBoundingClientRect().left - x(0)) * 60) / (w - 60))
      update(40 + Math.max(0, Math.min(60, i)))
    }
    box.replaceChildren(svg)
  }

  function impact() {
    const keys = Object.keys(assumptions)
    const bad = keys.find((key) => !$(key).validity.valid)
    $("export").disabled = Boolean(bad)
    if (bad) {
      for (const k of ["net", "capacity", "exposure", "run", "hours"]) put(k, "—")
      put("breakEven", $(bad).validationMessage)
      return
    }
    costs = Object.fromEntries(keys.map((key) => [key, $(key).valueAsNumber]))
    scenario = project(m, costs)
    const p = scenario
    put("net", dollars(p.net))
    $("net").className = p.net < 0 ? "loss" : "gain"
    put("hours", format(p.hours) + " reviewer hours freed per month")
    put("capacity", dollars(p.capacity_value))
    put("exposure", dollars(-p.error_allowance))
    put("run", dollars(-costs.monthlyCost))
    let msg =
      "Break-even cost per false approval is " +
      (p.breakEven == null ? "undefined" : dollars(p.breakEven, 2)) +
      "."
    if (p.capacity_value < costs.monthlyCost)
      msg = "The time saved does not cover operating costs, even if errors cost $0."
    else if (p.breakEven == null)
      msg = "No projected false approvals in this scenario. There is no per-error break-even estimate."
    put(
      "breakEven",
      format(p.manual) + " manual reviews and " + format(p.audits) + " audits per month. " + msg,
    )
  }

  function show() {
    const filtered = cases.filter(
      (row) =>
        ($("service").value === "all" || row[2] === $("service").value) &&
        (filter === "all" || route(row, score / 100) === filter),
    )
    const n = filtered.length
    const first = page * pageSize,
      last = Math.min(first + pageSize, n)
    put("count", n + " of " + cases.length + " requests")
    for (const b of $("filters").children) b.setAttribute("aria-pressed", b.value === filter)
    $("prev").disabled = first === 0
    $("next").disabled = last >= n
    put("page", n ? first + 1 + "–" + last + " of " + n : "No matches")
    if (!n) {
      $("rows").replaceChildren(el("p", "No requests match these filters at the selected threshold."))
      return
    }
    const table = el("table"),
      head = table.createTHead().insertRow(),
      body = table.createTBody()
    table.setAttribute("aria-label", "Synthetic prior authorization requests")
    for (const field of headers) {
      const th = el("th", field)
      th.scope = "col"
      head.append(th)
    }
    for (const row of filtered.slice(first, last)) {
      const tr = body.insertRow(),
        action = route(row, score / 100)
      const values = [
        ...row.slice(0, 4),
        (100 * row[4]).toFixed(6).replace(/0{1,5}$/, "") + "%",
        row[5] ? "Approved" : "Denied",
        states[action],
      ]
      values.forEach((v, i) => {
        const td = tr.insertCell()
        td.dataset.label = headers[i]
        const span = el("span", v)
        if (i === 4) span.title = "Model score " + row[4] + " compared with " + score / 100
        if (i === 6) span.className = "status " + action
        td.append(span)
      })
    }
    $("rows").replaceChildren(table)
  }
  function update(value) {
    score = value
    m = grid[score - 40]
    $("threshold").value = score
    $("threshold").setAttribute("aria-valuetext", score + " percent")
    $("threshold").style.setProperty("--progress", ((score - 40) / 60) * 100 + "%")
    put("score", score + "%")
    put("policyName", score === base ? "Selected on validation" : "Exploratory scenario")
    for (const b of $("presets").children) b.setAttribute("aria-pressed", Number(b.value) === score)
    put("auto", pct(m.automation))
    put("autoDetail", m.auto + " of " + m.n + " requests")
    put("precision", pct(m.precision))
    put("precisionDetail", m.auto ? m.tp + " of " + m.auto + " agreed" : "No proposals")
    put("recall", pct(m.recall))
    put("recallDetail", m.tp + " of " + m.positives + " approvals")
    put("false", m.fp)
    put("manual", m.manual)
    put("manualDetail", pct(m.manual / m.n) + " of requests")
    $("inspect").disabled = !m.fp
    page = 0
    chart()
    impact()
    show()
  }
  function resetCosts() {
    for (const [key, v] of Object.entries(assumptions)) $(key).value = v
  }
  function reset() {
    resetCosts()
    filter = "review"
    $("service").value = "all"
    update(base)
  }
  for (const v of [...new Set([70, base, 90, 95])].sort((a, b) => a - b)) {
    const b = el("button", (v === base ? "Validation · " : "") + v + "%")
    b.value = v
    b.onclick = () => update(v)
    $("presets").append(b)
  }
  for (const [value, name] of Object.entries(labels)) {
    const b = el("button", name)
    b.value = value
    b.onclick = () => {
      filter = value
      page = 0
      show()
    }
    $("filters").append(b)
  }
  $("service").add(new Option("All services", "all"))
  for (const s of [...new Set(cases.map((row) => row[2]))].sort()) $("service").add(new Option(s, s))
  $("service").onchange = () => {
    page = 0
    show()
  }
  $("threshold").oninput = () => update(Number($("threshold").value))
  $("reset").onclick = reset
  $("defaults").onclick = () => {
    resetCosts()
    impact()
  }
  $("prev").onclick = () => {
    page--
    show()
  }
  $("next").onclick = () => {
    page++
    show()
  }
  $("inspect").onclick = () => {
    filter = "error"
    page = 0
    $("service").value = "all"
    show()
    $("filters").querySelector("[aria-pressed=true]").focus({ preventScroll: true })
    $("queue").scrollIntoView()
  }
  for (const key of Object.keys(assumptions)) $(key).oninput = impact
  $("export").onclick = () => {
    const lines = [
      ["section", "metric", "value"],
      ["replay", "data", "synthetic"],
      ["replay", "model", model],
      ["replay", "validation_cutoff", cutoff],
      ["replay", "explored_cutoff", score / 100],
    ]
    for (const [group, obj] of [
      ["test", m],
      ["assumption", costs],
      ["monthly_USD_and_workload", scenario],
    ]) {
      for (const [key, v] of Object.entries(obj)) lines.push([group, key, v == null ? "undefined" : v])
    }
    const a = el("a")
    a.href = URL.createObjectURL(
      new Blob([lines.map((row) => row.join(",")).join("\r\n")], { type: "text/csv" }),
    )
    a.download = "veterinary-scenario-" + score + ".csv"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  $("loading").hidden = true
  $("ready").hidden = false
  reset()
  new ResizeObserver(chart).observe($("chart"))
}

fetch("./replay.json")
  .then((r) => {
    if (!r.ok) throw new Error("Replay file unavailable")
    return r.json()
  })
  .then(run)
  .catch((err) => {
    $("ready").hidden = true
    $("loading").hidden = false
    put(
      "loading",
      "Unable to load the synthetic replay. Try refreshing the page or running a local HTTP server.",
    )
    console.error(err)
  })
