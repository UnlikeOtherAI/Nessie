/**
 * `pnpm --filter @nessie/worker eval:agent-communication` — opt-in, never in CI.
 * Calls a real model, prints evidence for a person to read, needs no database
 * and touches no product data. Exits 0 whatever the grades say; non-zero only
 * when the harness itself fails. See docs/testing/agent-communication-evaluation.md.
 */
import { parseArgs } from 'node:util'
import { POLICY_WORK_QUIET_MARK } from '@nessie/runtime'
import { gradePasses, judgeReply } from './judge.js'
import { measure } from './measure.js'
import { closeEndpoints, complete, resolveEndpoint, type Endpoint } from './model.js'
import { listExports, prepareReplay, readProductionMap, type ProductionMap } from './replay.js'
import { createReporter, REPLAY_CAVEAT, summaryTable } from './report.js'
import { prepareScenario } from './scenario-prompt.js'
import { SCENARIOS } from './scenarios/index.js'
import type { CaseResult, JudgeResult, Outcome, PreparedCase } from './types.js'

const { values } = parseArgs({
  options: {
    only: { type: 'string', multiple: true },
    repeat: { type: 'string', default: '1' },
    out: { type: 'string' },
    replay: { type: 'string' },
    production: { type: 'string' },
    'asked-for-references': { type: 'string', multiple: true },
    'no-judge': { type: 'boolean', default: false },
  },
  strict: true,
})

const repeat = Number(values.repeat)
if (!Number.isInteger(repeat) || repeat < 1) throw new Error('--repeat takes a whole number of at least 1')
const only = new Set(values.only ?? [])
const reporter = createReporter(values.out ?? null)

const ask = async (agent: Endpoint, prepared: PreparedCase): Promise<Outcome> => {
  try {
    const completion = await complete(agent, { messages: prepared.messages, tools: prepared.tools,
      stream: prepared.stream })
    if (completion.toolCalls.length) {
      return { kind: 'tool_call', text: completion.outputText,
        toolCalls: completion.toolCalls.map(call => ({ name: call.toolName, arguments: call.arguments })) }
    }
    if (!completion.outputText.trim()) {
      return { kind: 'empty', ...(completion.finishReason ? { finishReason: completion.finishReason } : {}) }
    }
    return { kind: 'reply', text: completion.outputText,
      ...(completion.finishReason ? { finishReason: completion.finishReason } : {}) }
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) }
  }
}

/** Measure and grade one reply; the quiet case is decided in code and never judged. */
const assess = async (prepared: PreparedCase, outcome: Outcome, judge: Endpoint | null, repeatIndex: number,
  agentModel: string): Promise<CaseResult> => {
  const base = { mode: prepared.mode, case: prepared.case, variant: prepared.variant, repeat: repeatIndex,
    model: agentModel, judgeModel: judge?.model ?? null, ...(prepared.note ? { note: prepared.note } : {}) }
  const text = outcome.kind === 'reply' || outcome.kind === 'tool_call' ? outcome.text : ''
  const measurements = outcome.kind === 'reply' ? measure(text, prepared.operationNames) : null
  if (prepared.expectQuiet) {
    const quiet = outcome.kind === 'reply' && text.trim() === POLICY_WORK_QUIET_MARK
    return { ...base, outcome, measurements, pass: quiet,
      judge: { status: 'skipped', reason: quiet ? 'quiet completion mark alone, as expected'
        : 'expected the quiet completion mark alone' } }
  }
  if (outcome.kind !== 'reply') {
    return { ...base, outcome, measurements, pass: outcome.kind === 'error' ? null : false,
      judge: { status: 'skipped', reason: `no written reply (${outcome.kind})` } }
  }
  const graded: JudgeResult = judge ? await judgeReply(judge, prepared.judge, text)
    : { status: 'skipped', reason: '--no-judge' }
  return { ...base, outcome, measurements, judge: graded,
    pass: graded.status === 'graded' ? gradePasses(graded.grade, prepared.judge.mustConvey) : null }
}

const runScenarios = async (agent: Endpoint, judge: Endpoint | null): Promise<CaseResult[]> => {
  const selected = SCENARIOS.filter(scenario => only.size === 0 || only.has(scenario.name))
  const unknown = [...only].filter(name => !SCENARIOS.some(scenario => scenario.name === name))
  if (unknown.length) throw new Error(`unknown case: ${unknown.join(', ')}`)
  const results: CaseResult[] = []
  // One case at a time: the local model also serves production local inference.
  for (const scenario of selected) {
    const prepared = prepareScenario(scenario)
    for (let index = 1; index <= repeat; index += 1) {
      const result = await assess(prepared, await ask(agent, prepared), judge, index, agent.model)
      reporter.line(result)
      results.push(result)
    }
  }
  return results
}

const runReplay = async (path: string, agent: Endpoint, judge: Endpoint | null): Promise<CaseResult[]> => {
  reporter.text(`# ${REPLAY_CAVEAT}`)
  const productionMap: ProductionMap = values.production ? readProductionMap(values.production) : {}
  const askedForReferences = new Set(values['asked-for-references'] ?? [])
  const results: CaseResult[] = []
  let failedFiles = 0
  for (const file of listExports(path)) {
    let replay
    try {
      replay = prepareReplay(file, { productionMap, askedForReferences })
    } catch (error) {
      failedFiles += 1
      reporter.text(JSON.stringify({ mode: 'replay', file, error: error instanceof Error ? error.message : String(error) }))
      continue
    }
    if (only.size && !only.has(replay.name)) continue
    const [stored] = replay.variants
    const production: Outcome = replay.production
      ? { kind: 'reply', text: replay.production } : { kind: 'empty', finishReason: 'not in the export or sidecar' }
    const productionResult = await assess({ ...stored!, variant: 'production' }, production, judge, 1, 'production')
    reporter.line(productionResult)
    results.push(productionResult)
    for (const variant of replay.variants) {
      for (let index = 1; index <= repeat; index += 1) {
        const result = await assess(variant, await ask(agent, variant), judge, index, agent.model)
        reporter.line(result)
        results.push(result)
      }
    }
  }
  if (failedFiles) reporter.text(`# ${failedFiles} export file(s) could not be replayed; see the error lines above.`)
  return results
}

let agent: Endpoint | null = null
let judge: Endpoint | null = null
try {
  agent = await resolveEndpoint('agent')
  judge = values['no-judge'] ? null : await resolveEndpoint('judge')
  reporter.text(`# agent-communication evaluation: agent ${agent.model} at ${agent.url} (${agent.provider})`
    + (judge ? `, judge ${judge.model} at ${judge.url} (${judge.provider})` : ', no judge'))
  const results = values.replay ? await runReplay(values.replay, agent, judge) : await runScenarios(agent, judge)
  reporter.text('')
  reporter.text(summaryTable(results))
} finally {
  closeEndpoints(agent, judge)
}
