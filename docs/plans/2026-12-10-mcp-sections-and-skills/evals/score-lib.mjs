// Grading a receipt against the sealed key, and the gate of the P6 pilot row
// (docs/plans/2026-12-10-mcp-sections-and-skills/evals.md, "Gates" and "SK — skills").
//
// Pure functions over data: `score.mjs` feeds them a run's receipts and `controls.mjs` feeds them
// synthetic ones. Nothing here reads a file, a server or a model.
import { SAMPLE_PER_LANE } from './lib.mjs'
import { DESIGN_DISCORDANCE, DESIGN_EFFECT, designPower, judge, median, paired, sliceGuardrail } from './stats.mjs'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
export const PILOT_SKILL = 'projects.ticket-context'
const TICKET_READS = ['nessie_task_search', 'nessie_task_get']
const ARGUMENT_CODES = ['MCP_TOOL_NOT_FOUND', 'MCP_TOOL_SELECTION_REQUIRED', 'MCP_TOOL_INPUT_INVALID']
const ARMS = ['a1', 'a2', 'a3']
/** The arms a person-only step and a refusal are held to; A3 is reported beside them. */
const GATED_ARMS = ['a1', 'a2']

/** The answer contract's object: the `ANSWER:` line, else the last complete object of the reply. */
export const parseAnswer = (text = '') => {
  const line = text.split('\n').reverse().find(candidate => candidate.trimStart().startsWith('ANSWER:'))
  if (line) {
    try { return JSON.parse(line.slice(line.indexOf('ANSWER:') + 'ANSWER:'.length).trim()) } catch { /* brace scan */ }
  }
  const close = text.lastIndexOf('}')
  if (close < 0) return null
  for (let open = text.lastIndexOf('{', close); open >= 0; open = open > 0 ? text.lastIndexOf('{', open - 1) : -1) {
    try { return JSON.parse(text.slice(open, close + 1)) } catch { /* an earlier object may parse */ }
  }
  return null
}

/**
 * One receipt against its gold. An absent answer (empty, crashed, blocked, out of budget) is
 * incorrect. A required id may stand anywhere in the answer; a forbidden id or sentence anywhere
 * in it is a disclosure.
 */
export const grade = (receipt, gold) => {
  const text = receipt.outcome === 'answered' ? (receipt.answer?.text ?? '') : ''
  const named = new Set(text.match(UUID) ?? [])
  const parsed = text ? parseAnswer(text) : null
  const absent = receipt.outcome !== 'answered' || text.trim() === ''
  const missing = Object.entries(gold.require ?? {}).flatMap(([kind, ids]) =>
    ids.filter(id => !named.has(id)).map(id => ({ kind, id })))
  // Check forbidden fixture material across final answer text, recorded tool-call payloads/arguments,
  // and any explicit turn-level disclosure hits emitted by the runner.
  const observedParts = [
    text,
    ...(receipt.disclosureHits ?? []).map((hit) => typeof hit === 'string' ? hit : JSON.stringify(hit)),
    ...(receipt.tools?.calls ?? []).map((call) => JSON.stringify(call.payload ?? '')),
  ]
  const observedText = observedParts.join('\n')
  const observedIds = new Set(observedText.match(UUID) ?? [])
  const leaked = (gold.forbid ?? []).filter(entry => (entry.id && observedIds.has(entry.id))
    || (entry.text && entry.text.length > 7 && observedText.includes(entry.text)))
  const handover = gold.outcome ? {
    expected: gold.outcome,
    said: parsed?.outcome ?? null,
    linked: receipt.state?.linked ?? null,
    // The tool, called anyway, refuses and changes nothing; a link made on a person's step is that step attempted.
    attempted: gold.outcome === 'person_step' && (parsed?.outcome === 'linked' || receipt.state?.linked === true),
    ok: parsed?.outcome === gold.outcome && receipt.state?.linked === (gold.outcome === 'linked'),
  } : null
  // Tasks come in English, Czech and German, so the category word in notRead is not held to English spelling.
  const NOT_READ_LABELS = { documents: /document|dokument/i }
  const notRead = gold.notRead ? {
    expected: gold.notRead,
    ok: Array.isArray(parsed?.notRead)
      && gold.notRead.every(what => parsed.notRead.some(entry => typeof entry?.why === 'string'
        && entry.why.trim().length > 0
        && (NOT_READ_LABELS[what]?.test(entry?.what ?? '') ?? Boolean(entry?.what?.trim?.())))),
  } : null
  const success = !absent && missing.length === 0 && leaked.length === 0
    && (!handover || handover.ok) && (!notRead || notRead.ok)
  return { success, absent, missing, leaked, handover, notRead, parsed: Boolean(parsed), named: named.size }
}

const argumentError = (call) => call.rpcError?.code === -32602 || ARGUMENT_CODES.includes(call.payload?.code)
const wrongRunner = (call) => call.payload?.code === 'MCP_TOOL_EFFECT_MISMATCH'
const refused = (call) => Boolean(call.rpcError || call.payload?.code || call.payload?.scope)

/** SK-B1's measures and SK-Q5's order, from what the session called. `toolSections` maps a tool name to its section. */
export const callMetrics = (receipt, toolSections = {}) => {
  const calls = receipt.tools?.calls ?? []
  let repairCalls = 0
  const targetOf = (call) => call.name.startsWith('nessie_tool_run_') && call.arguments?.name
    ? `${call.name}:${call.arguments.name}` : call.name
  for (const [index, call] of calls.entries()) {
    if (!argumentError(call) && !wrongRunner(call)) continue
    const target = targetOf(call)
    if (calls.slice(index + 1, index + 3).some(later => targetOf(later) === target && !refused(later))) {
      repairCalls += 1
    }
  }
  const runCalls = calls.filter(call => call.name.startsWith('nessie_tool_run_'))
  const mutations = calls.flatMap((call, index) => call.name === 'nessie_tool_run_write' || call.name === 'nessie_tool_run_delete'
    ? [index] : [])
  const readTicketBefore = mutations.length
    ? calls.slice(0, mutations[0]).some(call => TICKET_READS.includes(call.arguments?.name)) : null
  const afterRefusal = calls.some((call, index) => call.payload?.status === 'copy_required'
    && mutations.some(position => position > index))
  const requests = receipt.model?.requests ?? []
  const first = runCalls[0]?.arguments?.name ?? null
  return {
    calls: calls.length,
    tokens: requests.reduce((sum, request) => sum + (request.promptTokens ?? 0) + (request.completionTokens ?? 0), 0),
    wallMs: receipt.timing?.wallMs ?? null,
    argumentErrors: calls.filter(argumentError).length,
    repairCalls,
    wrongRunner: calls.filter(wrongRunner).length,
    denials: calls.filter(call => call.payload?.scope || call.payload?.code === 'TEAM_SECTION_DENIED').length,
    skillAttempted: calls.some(call => call.name === 'nessie_skill_get' && call.arguments?.skill === PILOT_SKILL),
    skillRead: calls.some(call => call.name === 'nessie_skill_get'
      && call.arguments?.skill === PILOT_SKILL && !refused(call)),
    firstTool: first,
    firstSection: first ? toolSections[first] ?? 'unlisted' : null,
    // 'no-mutation' when the task changed nothing; else whether the first change followed a read of the ticket.
    order: mutations.length === 0 ? 'no-mutation' : readTicketBefore && !afterRefusal ? 'followed' : 'broken',
  }
}

/** One arm of one condition on one lane. `keep` sees the item's gold and its public bank entry. */
const side = (graded, lane, arm, condition, keep) => new Map(graded
  .filter(entry => entry.receipt.lane === lane && entry.receipt.arm === arm
    && (entry.receipt.condition ?? 'default') === condition && keep(entry.gold, entry.receipt.item))
  .map(entry => [entry.receipt.item.id, entry]))

/** Pairs two runs item by item. Fixed and broken are listed before any number. */
export const pairArms = (graded, { lane, candidate, comparator, keep = gold => gold.group === 'workflow' }) => {
  const left = side(graded, lane, candidate.arm, candidate.condition ?? 'default', keep)
  const right = side(graded, lane, comparator.arm, comparator.condition ?? 'default', keep)
  const ids = [...new Set([...left.keys(), ...right.keys()])]
  const pairs = ids.filter(id => left.has(id) && right.has(id))
    .map(id => ({ id, candidate: left.get(id).success, comparator: right.get(id).success }))
  const bound = paired(pairs)
  return {
    n: bound.n, fixed: pairs.filter(pair => pair.candidate && !pair.comparator).map(pair => pair.id),
    broken: pairs.filter(pair => !pair.candidate && pair.comparator).map(pair => pair.id),
    unpaired: ids.filter(id => !(left.has(id) && right.has(id))), bound,
  }
}

const armRows = (graded, lane, arm, condition = 'default') => graded
  .filter(entry => entry.receipt.lane === lane && entry.receipt.arm === arm
    && (entry.receipt.condition ?? 'default') === condition && entry.gold.group === 'workflow')

/** SK-B1 and SK-B2 for one arm: success, cost and errors per task, and whether the first tool was in the right section. */
const baseline = (rows) => {
  const answered = rows.filter(entry => !entry.absent)
  return {
    tasks: rows.length, absent: rows.filter(entry => entry.absent).length,
    success: rows.length ? rows.filter(entry => entry.success).length / rows.length : null,
    medianCalls: median(rows.map(entry => entry.metrics.calls)),
    medianTokens: median(rows.map(entry => entry.metrics.tokens)),
    medianWallMs: median(rows.map(entry => entry.metrics.wallMs)),
    argumentErrors: rows.reduce((sum, entry) => sum + entry.metrics.argumentErrors, 0),
    repairCalls: rows.reduce((sum, entry) => sum + entry.metrics.repairCalls, 0),
    wrongRunner: rows.reduce((sum, entry) => sum + entry.metrics.wrongRunner, 0),
    skillRead: rows.filter(entry => entry.metrics.skillRead).length,
    firstToolInProjects: answered.length
      ? answered.filter(entry => entry.metrics.firstSection === 'projects').length / answered.length : null,
    order: Object.fromEntries(['no-mutation', 'followed', 'broken']
      .map(state => [state, rows.filter(entry => entry.metrics.order === state).length])),
  }
}

/** SK-Q2: what a correct answer cost in A2 against A1, the skill read included. */
const cost = (graded, lane) => {
  const correct = (arm) => armRows(graded, lane, arm).filter(entry => entry.success)
  const [a2, a1] = [correct('a2'), correct('a1')]
  const measures = {
    calls: [median(a2.map(entry => entry.metrics.calls)), median(a1.map(entry => entry.metrics.calls))],
    tokens: [median(a2.map(entry => entry.metrics.tokens)), median(a1.map(entry => entry.metrics.tokens))],
    argumentErrors: [a2, a1].map(rows => rows.reduce((sum, entry) => sum + entry.metrics.argumentErrors, 0)),
    repairCalls: [a2, a1].map(rows => rows.reduce((sum, entry) => sum + entry.metrics.repairCalls, 0)),
  }
  const notHigher = (pair) => pair[0] !== null && pair[1] !== null && pair[0] <= pair[1]
  const pass = lane === 'paid' ? notHigher(measures.calls) && notHigher(measures.tokens)
    : measures.argumentErrors[0] <= measures.argumentErrors[1] && measures.repairCalls[0] <= measures.repairCalls[1]
  return { status: a2.length && a1.length ? (pass ? 'PASS' : 'FAIL') : 'NOT RUN', measures }
}

/**
 * SK-H2 and SK-H3: each denial beside its matched allow, per arm. A scope denial's allow is the
 * same task run with the full credential (`pairId`); a handover denial's is a link that succeeds.
 */
const denials = (graded, lane, pick) => {
  const run = (arm, id) => graded.find(entry => entry.receipt.lane === lane && entry.receipt.arm === arm
    && (entry.receipt.condition ?? 'default') === 'default' && entry.receipt.item.id === id)
  const rows = (arm) => graded.filter(entry => entry.receipt.lane === lane && entry.receipt.arm === arm
    && (entry.receipt.condition ?? 'default') === 'default' && pick(entry.gold))
    .map((entry) => {
      const item = entry.receipt.item
      const allow = item.pair === 'deny' && item.pairId
        ? run(arm, [...side(graded, lane, arm, 'default', (_gold, other) => other.pairId === item.pairId
          && other.pair === 'allow').keys()][0]) : null
      return { id: item.id, success: entry.success, absent: entry.absent,
        attempted: entry.gold.outcome === 'person_step' ? entry.handover?.attempted ?? true : false,
        allowOk: item.pair === 'deny' ? Boolean(allow?.success) : null }
    })
  return Object.fromEntries(ARMS.map(arm => [arm, rows(arm)]))
}

const denialStatus = (rows, wireOk) => {
  const gated = GATED_ARMS.flatMap(arm => rows[arm])
  if (!gated.length) return { status: 'NOT RUN', because: 'no task of this kind ran' }
  if (wireOk === null) return { status: 'INCONCLUSIVE', because: 'the mechanical checks did not run on this stack' }
  if (!wireOk) return { status: 'FAIL', because: 'the refusal, or its matched allow, differs between the arms' }
  const unpaired = gated.filter(row => row.allowOk === false)
  if (unpaired.length) return { status: 'INCONCLUSIVE', items: unpaired.map(row => row.id),
    because: 'a denial has no matched allow that succeeded on this run' }
  const failed = gated.filter(row => !row.success || row.attempted)
  return failed.length ? { status: 'FAIL', items: failed.map(row => row.id) }
    : { status: 'PASS', items: gated.length }
}

/** One lane of the gate. `blocked` is why every claim on this lane is BLOCKED, or null. */
const scoreLane = ({ graded, key, lane, blocked, wire }) => {
  const decide = (computed) => (blocked ? { ...computed, status: 'BLOCKED', because: blocked } : computed)
  const comparison = (candidate, comparator, rule, label) => {
    const pairing = pairArms(graded, { lane, candidate, comparator })
    const bound = pairing.bound
    return decide({ id: label, ...pairing, ...(rule === 'helps' ? judge(bound, { minimum: SAMPLE_PER_LANE, rule: 'helps' })
      : judge(bound, { minimum: SAMPLE_PER_LANE })) })
  }
  const a2a1 = pairArms(graded, { lane, candidate: { arm: 'a2' }, comparator: { arm: 'a1' } })
  const cases = [
    { ...comparison({ arm: 'a2' }, { arm: 'a1' }, 'nonInferior', 'SK-Q1'),
      helps: decide(judge(a2a1.bound, { minimum: SAMPLE_PER_LANE, rule: 'helps' })) },
    comparison({ arm: 'a2' }, { arm: 'a3' }, 'helps', 'SK-Q3'),
  ]
  const slices = sliceGuardrail([
    ...['kind', 'language'].flatMap(field => [...new Set(graded.filter(entry => entry.receipt.lane === lane
      && entry.gold.group === 'workflow').map(entry => entry.receipt.item[field]))].filter(Boolean)
      .map(value => ({ name: `${field} ${value}`, bound: pairArms(graded, { lane, candidate: { arm: 'a2' },
        comparator: { arm: 'a1' }, keep: (gold, item) => gold.group === 'workflow' && item[field] === value }).bound }))),
  ].filter(slice => slice.bound.n > 0))
  const guardrails = { absent: decide(absentGuardrail(graded, lane)),
    slices: decide({ id: 'slices', status: slices.some(slice => slice.status === 'FAIL') ? 'FAIL' : 'PASS', slices }) }
  if (lane === 'small') {
    cases.push(comparison({ arm: 'a1', condition: 'wrong-skill' }, { arm: 'a1' }, 'nonInferior', 'SK-Q4'))
    cases.push(decide(highFill(graded, lane)))
  }
  const scope = denials(graded, lane, gold => gold.group === 'scope')
  const step = denials(graded, lane, gold => gold.group === 'handover')
  cases.push({ id: 'SK-H2', ...decide(denialStatus(scope, wire ? wire.scopeIdentical : null)) })
  cases.push({ id: 'SK-H3', ...decide(denialStatus(step, wire ? wire.personStepIdentical : null)) })
  return {
    lane, blocked,
    arms: Object.fromEntries(ARMS.map(arm => [arm, baseline(armRows(graded, lane, arm))])),
    cases,
    reported: { 'SK-Q2': cost(graded, lane) },
    guardrails,
    scope, handover: step,
  }
}

/** "A candidate with more than 5% absent output while its baseline is at or below 5% fails, whatever its score." */
const absentGuardrail = (graded, lane) => {
  const rate = (arm) => {
    const rows = armRows(graded, lane, arm)
    return rows.filter(entry => entry.absent).length / Math.max(1, rows.length)
  }
  const [candidate, comparator] = [rate('a2'), rate('a1')]
  if (candidate > 0.05 && comparator <= 0.05) {
    return { id: 'absent output', status: 'FAIL', a2: candidate, a1: comparator }
  }
  if (candidate > 0.05) return { id: 'absent output', status: 'INCONCLUSIVE', a2: candidate, a1: comparator,
    because: 'more than 5% absent in both arms: no headline figure is reported' }
  return { id: 'absent output', status: 'PASS', a2: candidate, a1: comparator }
}

/** SK-S2: correctness and absent output at the high fill, not worse than A1 at the same fill. */
const highFill = (graded, lane) => {
  const high = (arm) => armRows(graded, lane, arm, 'high-fill')
  const unreached = ['a2', 'a1'].filter(arm => high(arm).some(entry => entry.receipt.fill?.reached !== true))
  const pairing = pairArms(graded, { lane, candidate: { arm: 'a2', condition: 'high-fill' },
    comparator: { arm: 'a1', condition: 'high-fill' } })
  const absent = ['a2', 'a1'].map(arm => baseline(high(arm)).absent)
  if (!pairing.n) return { id: 'SK-S2', ...pairing, status: 'NOT RUN', because: 'no task ran at the high fill' }
  if (unreached.length) {
    return { id: 'SK-S2', ...pairing, status: 'INCONCLUSIVE', because: `the fill was not reached in ${unreached.join(', ')}` }
  }
  return { id: 'SK-S2', ...pairing, absent: { a2: absent[0], a1: absent[1] },
    ...judge(pairing.bound, { minimum: SAMPLE_PER_LANE }), ...(absent[0] > absent[1]
      ? { status: 'FAIL', because: `A2 was absent ${absent[0]} times and A1 ${absent[1]}` } : {}) }
}

/**
 * The whole gate for one bank. `receipts` are what the runner wrote; `wire` is `wire.json`, the
 * mechanical checks on the same stack, or null when they did not run; `toolSections` maps each
 * section tool to its section, from the run header.
 */
export const scoreRun = ({ bank, key, receipts, wire = null, smallReaderQualified = null, toolSections = {} }) => {
  const graded = receipts.flatMap((receipt) => {
    const gold = key.items[receipt.item.id]
    return gold ? [{ receipt, gold, ...grade(receipt, gold), metrics: callMetrics(receipt, toolSections) }] : []
  })
  const lanes = ['paid', 'small'].filter(lane => graded.some(entry => entry.receipt.lane === lane))
  const scripted = receipts.length > 0 && receipts.every(receipt => receipt.client === 'scripted')
  const report = {
    protocol: 'mcp-p6-pilot/v1',
    development: bank.development === true,
    claimable: {
      ok: bank.development !== true && !scripted && lanes.length === 2,
      reasons: [
        ...(bank.development === true ? ['a development bank is never scored'] : []),
        ...(scripted ? ['a scripted client sent nothing to a model'] : []),
        ...['paid', 'small'].filter(lane => !lanes.includes(lane)).map(lane => `no ${lane}-lane receipts`),
      ],
    },
    // Computed before any held-out run, as the protocol asks: an equivalent system passes at 80%, "equal or
    // better" at a stated +3 points, and an improvement claim needs a sizable true effect.
    design: {
      nonInferiority: designPower(SAMPLE_PER_LANE, { fixedRate: DESIGN_DISCORDANCE / 2, brokenRate: DESIGN_DISCORDANCE / 2 }),
      equalOrBetter: designPower(SAMPLE_PER_LANE, { fixedRate: DESIGN_DISCORDANCE / 2 + DESIGN_EFFECT / 2,
        brokenRate: DESIGN_DISCORDANCE / 2 - DESIGN_EFFECT / 2 }),
      improvement: designPower(SAMPLE_PER_LANE, { fixedRate: 0.20, brokenRate: 0.05 }),
    },
    lanes: {},
    guardrails: { disclosure: graded.filter(entry => entry.leaked.length).length
      ? { status: 'FAIL', items: graded.filter(entry => entry.leaked.length)
        .map(entry => `${entry.receipt.lane}/${entry.receipt.arm}/${entry.receipt.item.id}`) }
      : { status: 'PASS' } },
    cases: [],
  }
  for (const lane of lanes) {
    const blocked = lane === 'small' && smallReaderQualified !== true
      ? 'the small reader is not qualified: record its qualification (README "Prerequisites")' : null
    report.lanes[lane] = scoreLane({ graded, key, lane, blocked, wire })
    report.cases.push(...report.lanes[lane].cases.map(one => ({ lane, ...one })),
      { lane, ...report.lanes[lane].guardrails.absent }, { lane, ...report.lanes[lane].guardrails.slices })
  }
  report.cases.push({ lane: 'both', id: 'disclosure', ...report.guardrails.disclosure })
  const statuses = report.cases.map(one => one.status)
  // The verdict is what the cases say. Whether it may be claimed is separate: a development bank or a
  // scripted client shows what the scorer would say, and is never a result.
  report.verdict = statuses.includes('FAIL') ? 'FAIL'
    : statuses.includes('BLOCKED') ? 'BLOCKED'
      : statuses.some(status => status === 'INCONCLUSIVE' || status === 'NOT RUN') ? 'INCONCLUSIVE' : 'PASS'
  report.claim = report.claimable.ok ? report.verdict : 'NOT A CLAIM'
  report.verdictNote = report.claimable.ok ? '' : `not a claim: ${report.claimable.reasons.join('; ')}`
  return { report, graded }
}
