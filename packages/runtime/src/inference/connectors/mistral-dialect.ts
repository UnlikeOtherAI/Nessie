import { createHash } from 'node:crypto'

/**
 * Mistral's own chat/completions dialect, reached directly or through a
 * Ledger service whose id starts with `mistral` (Ledger is byte-for-byte).
 * Sources: https://docs.mistral.ai/capabilities/reasoning/ and the chat
 * completions request schema at https://docs.mistral.ai/api/ (read 2026-11-10).
 *
 * - Thinking is `reasoning_effort`, and each model accepts its own subset of
 *   the API enum. No endpoint lists the subset, so the knowledge lives in the
 *   one table below, keyed by model-id prefix.
 * - With reasoning on, a reply's `content` is a list of `text` and `thinking`
 *   chunks; the shared reader (`openai-content-chunks.ts`) splits it.
 * - A turn's reasoning is replayed as a `thinking` chunk in the assistant
 *   message's content ("Do not strip ThinkChunk from assistant messages before
 *   replaying them"), never as `reasoning_content`, which Mistral does not
 *   define.
 * - The output cap is `max_tokens`; the schema has no `max_completion_tokens`
 *   and no `stream_options`, so neither travels. `prompt_cache_key` is
 *   documented and stays.
 */

type MistralLevel = 'low' | 'medium' | 'high'

type MistralReasoningModel = {
  /** Whether the model thinks at all, so a turn's thinking is replayed to it. */
  reasons: boolean
  prefix: string
  /** Levels the model documents for a thinking turn, lowest first. */
  levels: readonly MistralLevel[]
  /** Whether the model documents `none` (a non-thinking mode). */
  off: boolean
}

/**
 * Per-model reasoning facts, longest prefix first. Documented on the
 * reasoning page:
 * - Mistral Small 4 (`mistral-small-2603`) takes `high` and `none`.
 * - Mistral Large 4 (`mistral-large-4-0`) takes `low|medium|high` and "does not
 *   accept `none`, `minimal`, `xhigh`, or `max`".
 * - Ministral 3 (`ministral-*`) documents no reasoning: no effort is sent and
 *   no thinking is replayed to it.
 *
 * Any other Mistral model gets no `reasoning_effort` at all — no value is
 * accepted by every model, so it runs at its own default — while its replies
 * are still read for thinking chunks and its turns' thinking is replayed.
 */
const MISTRAL_REASONING_MODELS: readonly MistralReasoningModel[] = [
  { prefix: 'mistral-small-2603', levels: ['high'], off: true, reasons: true },
  { prefix: 'mistral-small-4', levels: ['high'], off: true, reasons: true },
  { prefix: 'mistral-large-4', levels: ['low', 'medium', 'high'], off: false, reasons: true },
  { prefix: 'ministral-', levels: [], off: false, reasons: false },
]

const RANK: Record<string, number> = { minimal: 0, low: 0, medium: 1, high: 2, xhigh: 2, max: 2 }

const modelFacts = (model: unknown) => {
  const id = typeof model === 'string' ? model.trim().toLowerCase().replace(/^mistral\//, '') : ''
  return MISTRAL_REASONING_MODELS.find((entry) => id.startsWith(entry.prefix))
}

/** The documented level nearest to the requested one; a tie goes up. */
const nearestLevel = (levels: readonly MistralLevel[], requested: unknown): MistralLevel => {
  const wanted = typeof requested === 'string' && requested in RANK ? RANK[requested]! : RANK.high!
  return levels.reduce((best, level) =>
    Math.abs(RANK[level]! - wanted) <= Math.abs(RANK[best]! - wanted) ? level : best)
}

/**
 * The effort to send, or `undefined` for none at all. A shown turn thinks at
 * the documented level nearest to the agent's (`high` when unset, Large 4's
 * recommended level); a silent call, a JSON call or effort `none` uses the
 * model's `none` where it documents one and its lowest level where it does not.
 */
export const mistralReasoningEffort = (
  model: unknown,
  requested: unknown,
  visible: boolean,
): string | undefined => {
  const facts = modelFacts(model)
  if (!facts || facts.levels.length === 0) return undefined
  if (!visible) return facts.off ? 'none' : facts.levels[0]
  return nearestLevel(facts.levels, requested)
}

// The historical Mistral tool-call id format. Current docs state no rule (their
// example id, `D681PevKs`, still has this shape); Nessie-made ids such as
// application-prepared exchanges do not, so they are mapped onto it.
const MISTRAL_TOOL_CALL_ID = /^[A-Za-z0-9]{9}$/
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/** Deterministic: the same id always yields the same wire id, so calls and results still pair. */
export const mistralToolCallId = (id: string): string => {
  if (MISTRAL_TOOL_CALL_ID.test(id)) return id
  const digest = createHash('sha256').update(id, 'utf8').digest()
  let out = ''
  for (let index = 0; index < 9; index += 1) out += BASE62[digest[index]! % 62]
  return out
}

type WireMessage = Record<string, unknown>

const assistantContent = (message: WireMessage, replay: boolean): unknown => {
  const reasoning = message.reasoning_content
  if (!replay || typeof reasoning !== 'string' || !reasoning) return message.content ?? ''
  const text = typeof message.content === 'string' ? message.content : ''
  return [
    { type: 'thinking', thinking: [{ type: 'text', text: reasoning }] },
    ...(text ? [{ type: 'text', text }] : []),
  ]
}

const mistralMessages = (messages: unknown, replay: boolean): unknown => {
  if (!Array.isArray(messages)) return messages
  return messages.map((entry: unknown) => {
    if (typeof entry !== 'object' || entry === null) return entry
    const message = entry as WireMessage
    if (message.role === 'tool' && typeof message.tool_call_id === 'string') {
      return { ...message, tool_call_id: mistralToolCallId(message.tool_call_id) }
    }
    if (message.role !== 'assistant') return message
    const rest: WireMessage = { ...message, content: assistantContent(message, replay) }
    Reflect.deleteProperty(rest, 'reasoning_content')
    if (Array.isArray(message.tool_calls)) {
      rest.tool_calls = message.tool_calls.map((call: unknown) =>
        typeof call === 'object' && call !== null && typeof (call as WireMessage).id === 'string'
          ? { ...(call as WireMessage), id: mistralToolCallId((call as WireMessage).id as string) }
          : call)
    }
    return rest
  })
}

/** Normalise one body for Mistral. Pure; fields Mistral does not define never travel. */
export const applyMistralDialect = (
  body: Record<string, unknown>,
  visible: boolean,
): Record<string, unknown> => {
  const rest = { ...body }
  for (const field of ['max_completion_tokens', 'max_tokens', 'reasoning_effort', 'stream_options',
    'thinking', 'enable_thinking']) Reflect.deleteProperty(rest, field)
  const maxTokens = typeof body.max_tokens === 'number' ? body.max_tokens
    : typeof body.max_completion_tokens === 'number' ? body.max_completion_tokens : undefined
  const effort = mistralReasoningEffort(body.model, body.reasoning_effort, visible)
  const replay = modelFacts(body.model)?.reasons ?? true
  return {
    ...rest,
    ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }),
    ...(effort === undefined ? {} : { reasoning_effort: effort }),
    ...(body.messages === undefined ? {} : { messages: mistralMessages(body.messages, replay) }),
  }
}
