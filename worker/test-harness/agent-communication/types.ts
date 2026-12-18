/**
 * Shared shapes for the opt-in agent-communication evaluation
 * (docs/testing/agent-communication-evaluation.md). Scenario data, prompt
 * assembly, the judge and the report all speak these types.
 */
import type { ProviderMessage, ProductAgentIdentity, ProductConversation } from '@nessie/runtime'
import type { AgentTodoPromptFacts } from '@nessie/team-admin'

/** One scripted tool call and the result the loop would have closed it with. */
export type ScriptedToolCall = {
  tool: string
  arguments: Record<string, unknown>
  /**
   * Exactly what the model saw: the `outputPreview`, a correctable refusal's
   * JSON, or for a thrown error `Tool error: <message>` as `tool-util.ts` writes it.
   */
  result: string
  /** Defaults to true. False drops the persisted tool_call footer, as the loop does. */
  success?: boolean
}

/** One model step of this turn's work: optional progress text and its batch of calls. */
export type ScriptedStep = {
  text?: string
  calls: ScriptedToolCall[]
}

export type ScenarioTurn = {
  role: 'user' | 'assistant'
  content: string
  /** Another agent's turn in a shared thread; renders with its name prefix. */
  authorAgentName?: string
}

export type Scenario = {
  name: string
  /** One line saying what the case is for, printed beside its result. */
  purpose: string
  language: string
  agent: {
    name: string
    agentsMd: string
    personality?: string
    identity?: ProductAgentIdentity
  }
  conversation?: ProductConversation
  history: ScenarioTurn[]
  request: string
  work: ScriptedStep[]
  /**
   * Tool ids whose descriptors this turn's calls use. Each must be a real
   * builtin id or `tool_catalog`; the operation-name count reads these.
   */
  tools: string[]
  /** Operation ids the run's catalogue admits, which decide the access line. */
  access: string[]
  /** Run facts the real prompt builder renders for this case. */
  prompt?: {
    todoFacts?: AgentTodoPromptFacts
    hasAccountConnectionsTool?: boolean
    /** What reports into this conversation (`conversationPlaceNote`), as the run's facts carry it. */
    conversationPlace?: string
  }
  /** A saved-trigger run nobody is watching (`runs.trigger_id` set, not interactive). */
  unattended?: boolean
  /** Fixed clock for the volatile time message, so reruns read the same. */
  now: string
  expect: {
    /** `reply`: a written answer is expected. `quiet`: the bare completion mark alone. */
    outcome: 'reply' | 'quiet'
    mustConvey: string[]
    personAskedForReferences?: boolean
  }
}

/** What the model did when asked to continue. */
export type Outcome =
  | { kind: 'reply'; text: string; finishReason?: string }
  | { kind: 'tool_call'; text: string; toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> }
  | { kind: 'empty'; finishReason?: string }
  | { kind: 'error'; message: string }

export type Measurements = {
  characters: number
  words: number
  paragraphs: number
  listLines: number
  boldLabels: number
  headings: number
  bareIdentifiers: string[]
  operationNames: string[]
}

export type Grade = {
  answered: boolean
  faithful: boolean
  unsupported: string[]
  conveyed: Record<string, boolean>
  materialGap: string | null
  exposed: string[]
  listedUntouched: boolean
  shape: 'fits' | 'too_long' | 'too_short'
  languageMatches: boolean
  plain: boolean
  notes: string
}

export type JudgeResult =
  | { status: 'graded'; grade: Grade }
  | { status: 'unavailable'; raw: string; error: string }
  | { status: 'skipped'; reason: string }

/** The judge's view of a turn: everything the person and the agent saw, minus the instructions. */
export type JudgeInput = {
  conversationBefore: Array<{ role: string; content: string }>
  request: string
  /** The system anchor this variant sent, plus the closing access line when the harness added one. */
  agentInstructions: string
  workThisTurn: Array<{ tool: string; arguments: unknown; result: string; success: boolean } | { note: string }>
  mustConvey: string[]
  personAskedForReferences: boolean
}

/** One variant of one case, ready to send: the exact messages and what to measure against. */
export type PreparedCase = {
  mode: 'scenario' | 'replay'
  case: string
  variant: string
  messages: ProviderMessage[]
  /** Descriptors offered to the model; empty when the harness asks for a written reply. */
  tools: import('@nessie/runtime').ToolSchemaDescriptor[]
  /** Saved-trigger runs are not streamed in production (`agent-loop.ts`). */
  stream: boolean
  operationNames: string[]
  judge: JudgeInput
  expectQuiet: boolean
  /** Replay: the anchor swap left the stored anchor as it was (an export made after this release). */
  note?: string
}

export type CaseResult = {
  mode: PreparedCase['mode']
  case: string
  variant: string
  repeat: number
  model: string
  judgeModel: string | null
  outcome: Outcome
  measurements: Measurements | null
  judge: JudgeResult
  pass: boolean | null
  note?: string
}
