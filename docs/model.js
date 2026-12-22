// A request below the cutoff always goes to a person. No automated denials.
export function route(row, cutoff) {
  return row[4] < cutoff ? "review" : row[5] === 1 ? "match" : "error"
}

export function evaluate(cases, cutoff) {
  if (!cases.length || !Number.isFinite(cutoff) || cutoff < 0 || cutoff > 1) {
    throw new RangeError("A nonempty replay and a cutoff between zero and one are required")
  }
  let tp = 0,
    fp = 0,
    positives = 0
  for (const row of cases) {
    const action = route(row, cutoff)
    if (action === "match") tp++
    if (action === "error") fp++
    positives += row[5]
  }
  const n = cases.length,
    auto = tp + fp
  return {
    n,
    tp,
    fp,
    positives,
    auto,
    manual: n - auto,
    automation: auto / n,
    precision: auto ? tp / auto : null,
    recall: positives ? tp / positives : null,
  }
}

export function project(m, a) {
  if (
    !["minutes", "volume", "hourly", "errorCost", "monthlyCost", "audit"].every(
      (key) => Number.isFinite(a[key]) && a[key] >= 0,
    ) ||
    a.audit > 100
  ) {
    throw new RangeError("Check the cost assumptions and audit share")
  }
  const auto = (a.volume * m.auto) / m.n
  const manual = a.volume - auto
  const audits = (auto * a.audit) / 100
  const hours = ((auto - audits) * a.minutes) / 60
  const capacity_value = hours * a.hourly
  const disagreements = (a.volume * m.fp) / m.n
  const error_allowance = disagreements * a.errorCost
  const net = capacity_value - error_allowance - a.monthlyCost
  const breakEven = disagreements ? (capacity_value - a.monthlyCost) / disagreements : null
  return { auto, manual, audits, hours, capacity_value, disagreements, error_allowance, net, breakEven }
}

// Both scenarios score the same requests. The only routing change is the cutoff.
export function changed(row, selected, reference) {
  return route(row, selected) !== route(row, reference)
}

export function delta(selected, reference) {
  const manual = selected.manual - reference.manual
  return { manual, disagreements: selected.fp - reference.fp, changed: Math.abs(manual) }
}

export function initialThreshold(value, fallback = 90) {
  return /^(?:[4-9][0-9]|100)$/.test(value ?? "") ? Number(value) : fallback
}
