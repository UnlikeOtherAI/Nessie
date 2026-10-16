export const distribution = (values) => {
  const sorted = [...values].sort((left, right) => left - right)
  if (!sorted.length) return { n: 0, median: null, p95: null, min: null, max: null }
  const middle = Math.floor(sorted.length / 2)
  return {
    n: sorted.length,
    median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    min: sorted[0], max: sorted.at(-1),
  }
}

export const summarizeRuns = (runs) => {
  const groups = new Map()
  for (const run of runs) {
    if (run.warmup || run.status !== 'passed') continue
    const key = `${run.scenario}/${run.viewport}/${run.profile}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(run)
  }
  return Object.fromEntries([...groups].map(([key, rows]) => [key, {
    readyMs: distribution(rows.map((row) => row.readyMs)),
    attempted: distribution(rows.map((row) => row.requests.attempted)),
    decodedBytes: distribution(rows.map((row) => row.requests.decodedBytes)),
    taskDurationMs: distribution(rows.map((row) => row.cpu.taskDurationMs)),
    longestTaskMs: distribution(rows.map((row) => Math.max(0, ...row.cpu.longTasks.map((entry) => entry.duration)))),
  }]))
}

export const compareResults = (baseline, candidate) => Object.fromEntries(
  Object.entries(candidate.summary).map(([key, value]) => {
    const before = baseline.summary[key]
    if (!before) return [key, { status: 'missing-baseline' }]
    const ms = value.readyMs.median - before.readyMs.median
    const percent = before.readyMs.median ? 100 * ms / before.readyMs.median : null
    const p95Ms = value.readyMs.p95 - before.readyMs.p95
    const p95Percent = before.readyMs.p95 ? 100 * p95Ms / before.readyMs.p95 : null
    return [key, { status: 'comparison', sampleCounts: [before.readyMs.n, value.readyMs.n],
      medianChangeMs: ms, medianChangePercent: percent,
      regressionNeedsInvestigation: (ms > 50 && percent > 5) || (p95Ms > 50 && p95Percent > 5),
      p95ChangeMs: p95Ms, p95ChangePercent: p95Percent,
      newLongTask: before.longestTaskMs?.p95 <= 50 && value.longestTaskMs?.p95 > 50,
      decodedByteChange: value.decodedBytes.median - before.decodedBytes.median }]
  }),
)
