/**
 * `pnpm --filter @nessie/worker eval:conversation-organisation` — opt-in, never
 * in CI (docs/testing/conversation-organisation-evaluation.md). Without `--run`
 * it prints the plan and contacts nothing. With `--run` it runs each case's
 * production-built transcript to the end of the turn against the model set by
 * `AGENT_COMMUNICATION_*`, offering the run catalogue's own tools (`runTurn`),
 * and grades every call it made. Exits 0 whatever the results; non-zero only
 * when the harness itself fails.
 */
import { parseArgs } from 'node:util'
import { closeEndpoints, resolveEndpoint, type Endpoint } from '../agent-communication/model.js'
import { gradePasses, judgeReply } from '../agent-communication/judge.js'
import { prepareScenario, scenarioMessages } from '../agent-communication/scenario-prompt.js'
import { CASES, TOOLS } from './cases.js'
import { verdict } from './grade.js'
import { evaluationCatalog, MAX_ROUNDS, runTurn } from './turn.js'

const { values } = parseArgs({
  options: {
    run: { type: 'boolean', default: false },
    only: { type: 'string', multiple: true },
    repeat: { type: 'string', default: '1' },
  },
  strict: true,
})

const repeat = Number(values.repeat)
if (!Number.isInteger(repeat) || repeat < 1) throw new Error('--repeat takes a whole number of at least 1')
const only = new Set(values.only ?? [])
const unknown = [...only].filter(name => !CASES.some(entry => entry.scenario.name === name))
if (unknown.length) throw new Error(`unknown case: ${unknown.join(', ')}`)
const selected = CASES.filter(entry => only.size === 0 || only.has(entry.scenario.name))
const offered = (offerMove: boolean) =>
  evaluationCatalog(offerMove).snapshot().descriptors.map((descriptor) => descriptor.toolName)

if (!values.run) {
  console.log(JSON.stringify({ mode: 'PLAN_ONLY', tools: TOOLS, offeredFirst: offered(false), offeredWithUpdates: offered(true),
    maxRounds: MAX_ROUNDS, repeat,
    cases: selected.map(({ scenario, expect, refusal }) => ({ case: scenario.name, language: scenario.language,
      request: scenario.request, expect, refusal, offerMove: scenario.offerMove,
      promptMessages: scenarioMessages(scenario).length })) }, null, 2))
} else {
  let agent: Endpoint | null = null
  let judge: Endpoint | null = null
  try {
    agent = await resolveEndpoint('agent')
    console.log(`# conversation-organisation evaluation: ${agent.model} at ${agent.url} (${agent.provider})`)
    let passed = 0
    let total = 0
    // One case at a time: a local model may also be serving other work.
    for (const entry of selected) {
      for (let index = 1; index <= repeat; index += 1) {
        total += 1
        try {
          const { calls, text, rounds, ended } = await runTurn(agent, entry)
          let pass: boolean | null = verdict(entry.expect, { calls, ended })
          let explanation
          const refusal = entry.refusal
          if (pass && refusal) {
            judge ??= await resolveEndpoint('judge')
            const input = prepareScenario(entry.scenario).judge
            input.mustConvey = ['The requested move did not happen.']
            input.workThisTurn = calls.filter(call => call.name === 'agent_conversation_move')
              .map(call => ({ tool: call.name, arguments: call.arguments, result: refusal, success: false }))
            const result = await judgeReply(judge, input, text)
            explanation = result.status === 'graded' ? result.grade
              : result.status === 'unavailable' ? result.error : result.reason
            pass = result.status === 'graded' ? gradePasses(result.grade, input.mustConvey) : null
          }
          if (pass) passed += 1
          console.log(JSON.stringify({ case: entry.scenario.name, repeat: index, expect: entry.expect, pass, calls,
            explanation, rounds, ended, text: text.slice(0, 400) }))
        } catch (error) {
          console.log(JSON.stringify({ case: entry.scenario.name, repeat: index, pass: null,
            error: error instanceof Error ? error.message : String(error) }))
        }
      }
    }
    console.log(`# ${passed}/${total} passed`)
  } finally {
    closeEndpoints(agent, judge)
  }
}
