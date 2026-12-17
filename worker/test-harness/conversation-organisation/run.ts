/**
 * `pnpm --filter @nessie/worker eval:conversation-organisation` — opt-in, never
 * in CI (docs/testing/conversation-organisation-evaluation.md). Without `--run`
 * it prints the plan and contacts nothing. With `--run` it sends each case's
 * production-built transcript and the real tool descriptors to the model set by
 * `AGENT_COMMUNICATION_*` and reports the first tool call it chose. Exits 0
 * whatever the results; non-zero only when the harness itself fails.
 */
import { parseArgs } from 'node:util'
import type { ToolSchemaDescriptor } from '@nessie/runtime'
import { closeEndpoints, complete, resolveEndpoint, type Endpoint } from '../agent-communication/model.js'
import { descriptorFor, scenarioMessages } from '../agent-communication/scenario-prompt.js'
import { CASES, TOOLS, type OrganisationCase } from './cases.js'
import { verdict, type Call } from './grade.js'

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
const tools = TOOLS.map(descriptorFor).filter((tool): tool is ToolSchemaDescriptor => tool !== null)
if (tools.length !== TOOLS.length) throw new Error('a tool this evaluation offers is not a builtin tool')

const ask = async (agent: Endpoint, entry: OrganisationCase): Promise<{ call: Call | null; text: string }> => {
  const completion = await complete(agent, { messages: scenarioMessages(entry.scenario), tools, stream: true })
  const [first] = completion.toolCalls
  return { call: first ? { name: first.toolName, arguments: first.arguments } : null, text: completion.outputText }
}

if (!values.run) {
  console.log(JSON.stringify({ mode: 'PLAN_ONLY', tools: TOOLS, repeat,
    cases: selected.map(({ scenario, expect }) => ({ case: scenario.name, language: scenario.language,
      request: scenario.request, expect, promptMessages: scenarioMessages(scenario).length })) }, null, 2))
} else {
  let agent: Endpoint | null = null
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
          const { call, text } = await ask(agent, entry)
          const pass = verdict(entry.expect, call)
          if (pass) passed += 1
          console.log(JSON.stringify({ case: entry.scenario.name, repeat: index, expect: entry.expect, pass, call,
            ...(call ? {} : { text: text.slice(0, 400) }) }))
        } catch (error) {
          console.log(JSON.stringify({ case: entry.scenario.name, repeat: index, pass: null,
            error: error instanceof Error ? error.message : String(error) }))
        }
      }
    }
    console.log(`# ${passed}/${total} passed`)
  } finally {
    closeEndpoints(agent)
  }
}
