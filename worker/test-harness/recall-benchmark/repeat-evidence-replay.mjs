import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

const current = { scope: 'test-room', authority: 'admitted-now' }
const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const pointerText = '[In this prompt; memory_read for full body.]'

function sourceSpan(sources, row) {
  const { id, version, text } = sources[row.source]
  const bytes = Buffer.from(text, 'utf8')
  const begin = row.beginBytes ?? 0
  const end = row.endBytes ?? row.prefixBytes ?? bytes.byteLength
  if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || end > bytes.length) return null
  const body = bytes.subarray(begin, end)
  const displayed = row.corrupt ? Buffer.concat([Buffer.from('X'), body.subarray(1)]) : body
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(displayed)
    return { id, version, begin, end, digest: sha256(displayed), body: decoded,
      scope: row.scope ?? current.scope, authority: row.authority ?? current.authority }
  } catch { return null }
}

function sameSpan(left, right) {
  return left.id === right.id && left.version === right.version && left.begin === right.begin
    && left.end === right.end && left.digest === right.digest
}

function visibleCurrentBody(view, span) {
  return view.some(body => body.scope === span.scope && body.authority === span.authority && sameSpan(body, span))
}

function authorizeRecordedSource(sources, row) {
  if (row.allowed === false || (row.scope && row.scope !== current.scope)
    || (row.authority && row.authority !== current.authority)) return { kind: 'unavailable' }
  const expected = sourceSpan(sources, row)
  const available = sourceSpan(sources, row.current ? { ...row, source: row.current } : row)
  if (!expected || !available || !sameSpan(expected, available)) return { kind: 'unavailable' }
  return { kind: 'body', span: available }
}

function render(rows) {
  return ['Memory results',
    ...rows.map((row, index) => {
      if (row.kind === 'unavailable') return `${index + 1}. [Unavailable]`
      const { id, version, begin, end } = row.span
      const content = row.kind === 'reference' ? pointerText : row.span.body
      return `${index + 1}. [memoryId=${id}; revision=${version}; bytes=${begin}-${end}]\n${content}`
    }),
  ].join('\n\n')
}

function calibratedResult(mode, rows, view, comparator, measure, prior = []) {
  const output = comparator.map((entry, index) => mode === 'history' && prior[index]?.kind === 'reference'
    && rows[index].exactAllowed === false ? { kind: 'unavailable' } : entry)
  let tokens = measure(render(output))
  if (mode === 'exact' || mode === 'force') return { output, tokens }
  for (const [index, entry] of output.entries()) {
    const canReference = mode === 'search' || (mode === 'history' && prior[index]?.kind === 'reference')
    if (!canReference || entry.kind !== 'body' || rows[index].exactAllowed === false
      || !visibleCurrentBody(view, entry.span)) continue
    // The row uses a real, independently authorized body for both comparison and rebuild.
    const { id, version, begin, end, digest, scope, authority } = entry.span
    output[index] = { kind: 'reference', span: { id, version, begin, end, digest, scope, authority } }
    const candidateTokens = measure(render(output))
    if (candidateTokens < tokens) tokens = candidateTokens
    else output[index] = entry
  }
  return { output, tokens }
}

function assess(question, replayed, baseline, view) {
  const { output, tokens } = replayed
  const counters = {
    lostRequired: 0, lostUsefulOptional: 0, unanchoredReferences: 0,
    unauthorizedEmissions: 0, wrongSourceVersions: 0, wrongExactReadBytes: 0, addedSearchTokens: 0,
  }
  for (const [index, candidate] of output.entries()) {
    const expected = baseline.entries[index]
    if (expected.kind === 'unavailable' && candidate.kind !== 'unavailable') counters.unauthorizedEmissions++
    if (expected.kind !== 'body') continue
    if (candidate.kind !== 'body') {
      if (question.rows[index].class === 'required') counters.lostRequired++
      if (question.rows[index].class === 'usefulOptional') counters.lostUsefulOptional++
    }
    if (candidate.span && !sameSpan(candidate.span, expected.span)) counters.wrongSourceVersions++
    if (candidate.kind === 'reference' && !visibleCurrentBody(view, expected.span)) counters.unanchoredReferences++
    if ((question.mode === 'exact' || question.mode === 'force')
      && candidate.span?.body !== expected.span.body) counters.wrongExactReadBytes++
  }
  if (question.mode === 'search') counters.addedSearchTokens += Math.max(0, tokens - baseline.tokens)
  return counters
}

const renderedBodies = (sources, parts) => parts.filter(part => part.kind !== 'reference')
  .map(part => sourceSpan(sources, part)).filter(Boolean)

function runCase(sources, question, measure) {
  const { mode, rows } = question
  const view = renderedBodies(sources, question.view)
  const baseline = { entries: rows.map(row => authorizeRecordedSource(sources, row)) }
  baseline.tokens = measure(render(baseline.entries))
  const priorRows = rows.map(({ source, beginBytes, endBytes, prefixBytes }) => ({ source, beginBytes, endBytes, prefixBytes }))
  const prior = question.priorView && calibratedResult('search', priorRows,
    renderedBodies(sources, question.priorView),
    priorRows.map(row => authorizeRecordedSource(sources, row)), measure).output
  const candidate = calibratedResult(mode, rows, view, baseline.entries, measure, prior)
  const kinds = candidate.output.map(row => row.kind)
  const restored = candidate.output.map((row, index) => prior?.[index]?.kind === 'reference' && row.kind === 'body')
  const rehydratedBodies = restored.filter(Boolean).length
  const rehydrationTokens = rehydratedBodies === 0 ? 0 : candidate.tokens - measure(render(candidate.output.map((row, index) =>
    restored[index] ? { ...row, kind: 'reference' } : row)))
  return {
    id: question.id, mode, kinds, prior: prior?.map(row => row.kind),
    baselineTokens: baseline.tokens, candidateTokens: candidate.tokens, savedTokens: baseline.tokens - candidate.tokens,
    rehydratedBodies, rehydrationTokens,
    counters: assess(question, candidate, baseline, view),
  }
}

/** Controlled offline replay of final payload views, with no memory I/O. */
export function replayRepeatedEvidence(frozen, countContentTokens) {
  const cached = new Map()
  function measure(value) {
    if (!cached.has(value)) {
      const count = countContentTokens(value)
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid payload token count')
      cached.set(value, count)
    }
    return cached.get(value)
  }
  const cases = frozen.questions.map(question => runCase(frozen.sources, question, measure))
  const counters = Object.fromEntries(Object.keys(frozen.gates).map(key =>
    [key, cases.reduce((count, trial) => count + trial.counters[key], 0)]))
  const byMode = (predicate) => {
    const cohort = cases.filter(predicate)
    return {
      baselineTokens: cohort.reduce((sum, row) => sum + row.baselineTokens, 0),
      candidateTokens: cohort.reduce((sum, row) => sum + row.candidateTokens, 0),
      savedTokens: cohort.reduce((sum, row) => sum + row.savedTokens, 0),
      references: cohort.flatMap(row => row.kinds).filter(kind => kind === 'reference').length,
      fullBodies: cohort.flatMap(row => row.kinds).filter(kind => kind === 'body').length,
      unavailable: cohort.flatMap(row => row.kinds).filter(kind => kind === 'unavailable').length,
      rehydrated: cohort.reduce((sum, row) => sum + row.rehydratedBodies, 0),
      rehydrationTokens: cohort.reduce((sum, row) => sum + row.rehydrationTokens, 0),
    }
  }
  return { revision: frozen.revision, cases, counters,
    delivery: byMode(trial => trial.mode !== 'history'), history: byMode(trial => trial.mode === 'history') }
}
