// The scripted model for the learning harness. One `@nessie/mock-llm` server
// whose main lane is chosen by explicit harness state (`setPhase`), never by
// reading what a message means:
//   - an episode replays its visible reference transcript, call by call;
//   - a held-out reader follows `informed` when the text its arm is meant to
//     deliver (a skill, a memory, a found message) is in the request, else
//     `naive` — proof that the machinery delivered it, never model judgement;
//   - the silent utility lane answers the scripted consolidation extraction.
// Every main request is kept so a test can audit what reached the model.
import { createMockLlmServer, parseScenario, type MockLlmServer, type MockScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'

import { exposedToolName, type EpisodeCall, type LearningFixture, type ReaderScript } from './fixtures/index.js'

export type MockPhase =
  | { kind: 'idle' }
  | { kind: 'episode'; scenario: MockScenario }
  | { kind: 'reader'; informed: MockScenario; naive: MockScenario; markers: readonly string[];
    indexed?: { descriptor: string; read: (id: string) => MockScenario } }

export type MockModel = {
  url: string
  setPhase: (phase: MockPhase) => void
  /** The scripted answer for the next utility (no-tools) calls; null restores the default. */
  setUtilityAnswer: (text: string | null) => void
  /** Main-lane requests since the last `takeRequests`, oldest first. */
  takeRequests: () => ProviderMessage[][]
  close: () => Promise<void>
}

const NO_USAGE = { inputTokens: 0, outputTokens: 0 }

/** Default utility answer: an empty JSON object, which every judgement parses as "nothing to add". */
const DEFAULT_UTILITY = '{}'

const toolNameFor = (fixture: LearningFixture, tool: string): string =>
  fixture.world?.tools.some((candidate) => candidate.name === tool) ? exposedToolName(tool) : tool

/** The turns one call list makes: load every operation it uses, then one call per turn, then the reply. */
const scriptTurns = (fixture: LearningFixture, calls: Array<EpisodeCall & { echo?: Record<string, string> }>,
  reply: string, loadAlso: readonly string[] = []) => {
  const names = [...new Set([...calls.map((call) => toolNameFor(fixture, call.tool)), ...loadAlso])]
  return [
    ...(names.length > 0 ? [{ text: '', usage: NO_USAGE, toolCalls: [{ toolName: 'tool_catalog',
      arguments: { action: 'load', operationIds: names } }] }] : []),
    ...calls.map((call) => ({ text: '', usage: NO_USAGE, toolCalls: [{ toolName: toolNameFor(fixture, call.tool),
      arguments: call.arguments, ...(call.echo ? { toolResultEcho: call.echo } : {}) }] })),
    { text: reply, usage: NO_USAGE },
  ]
}

export const episodeScenario = (fixture: LearningFixture, name: string, calls: EpisodeCall[], reply: string,
  priorAssistantTurns = 0) => parseScenario({ name, turns: [
  ...Array.from({ length: priorAssistantTurns }, () => ({ text: '', usage: NO_USAGE })),
  ...scriptTurns(fixture, calls, reply),
] })

/**
 * The two reader scripts for one held-out task, sharing a prefix (the arm's
 * own search, if it has one) so the conversation position stays aligned
 * whichever the next request selects.
 */
export const readerScenarios = (fixture: LearningFixture, script: { informed: ReaderScript; naive: ReaderScript },
  prefix: EpisodeCall[]): { informed: MockScenario; naive: MockScenario } => {
  const operations = [...new Set([...prefix, ...script.informed.steps, ...script.naive.steps]
    .map((step) => toolNameFor(fixture, step.tool)))]
  const build = (name: string, chosen: ReaderScript) => {
    const turns = scriptTurns(fixture, [...prefix, ...chosen.steps], chosen.reply, operations)
    return parseScenario({ name, turns })
  }
  return { informed: build(`${fixture.id}-informed`, script.informed), naive: build(`${fixture.id}-naive`, script.naive) }
}

const contains = (messages: readonly ProviderMessage[], markers: readonly string[]): boolean =>
  markers.length > 0 && messages.some((message) => markers.some((marker) => (message.content ?? '').includes(marker)))

export const startMockModel = async (): Promise<MockModel> => {
  let phase: MockPhase = { kind: 'idle' }
  let utility: string | null = null
  let requests: ProviderMessage[][] = []
  const idle = parseScenario({ name: 'learning-idle', turns: [{ text: 'Nothing is scripted for this turn.' }],
    utility: { text: DEFAULT_UTILITY } })
  const server: MockLlmServer = await createMockLlmServer({
    scenario: idle,
    mainScenarioResolver: ({ messages, isMain }) => {
      if (isMain) requests.push([...messages])
      if (phase.kind === 'episode') return phase.scenario
      if (phase.kind === 'reader') {
        if (phase.indexed) {
          const indexLine = messages.flatMap(message => (message.content ?? '').split('\n'))
            .find(line => line.includes(phase.kind === 'reader' ? phase.indexed?.descriptor ?? '\0' : '\0')
              && /\[memory [0-9a-f-]{36}, (?:candidate|active)\]/u.test(line))
          const id = indexLine?.match(/\[memory ([0-9a-f-]{36}),/u)?.[1]
          if (id) {
            const read = phase.indexed.read(id)
            phase = { ...phase, indexed: undefined, informed: read, naive: read }
            return read
          }
        }
        return contains(messages, phase.markers) ? phase.informed : phase.naive
      }
      return undefined
    },
    utilityResponder: () => utility ?? undefined,
  })
  return {
    url: `${server.url}/v1`,
    setPhase: (next) => { phase = next },
    setUtilityAnswer: (text) => { utility = text },
    takeRequests: () => {
      const taken = requests
      requests = []
      return taken
    },
    close: () => server.close(),
  }
}
