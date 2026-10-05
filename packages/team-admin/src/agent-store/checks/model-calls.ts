/**
 * How the rewrite and the judge talk to the model
 * (docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "The
 * model"). This package never calls a model itself: the worker injects one
 * call, wired to its inference graph, Ledger attribution and metering, and
 * everything here is orchestration around it — the per-call timeout, the
 * bound on calls in flight, and the strict reading of an answer.
 */

export type AgentStoreModelPurpose = 'rewrite' | 'judge'

export type AgentStoreModelRequest = {
  purpose: AgentStoreModelPurpose
  /** One of the two fixed prompts (`prompts.ts`), never anything from a version. */
  system: string
  /** The data block: one JSON object. */
  user: string
  /** Aborted on the call's timeout or when the job is told to stop. */
  signal: AbortSignal
}

/**
 * One isolated, tool-less model call: resolves with the answer's text, rejects
 * when there is none. The implementation meters every invocation before it
 * resolves or rejects, so an answer that is then refused is still real spend.
 */
export type AgentStoreModelCall = (request: AgentStoreModelRequest) => Promise<string>

export const AGENT_STORE_MODEL_TIMEOUT_MS = 60_000
export const AGENT_STORE_MODEL_CONCURRENCY = 4

export type AgentStoreModelOptions = {
  call: AgentStoreModelCall
  /** The job's own signal: a drain or a lost lock, after which nothing new starts and nothing is written. */
  signal?: AbortSignal
  timeoutMs?: number
  concurrency?: number
}

/** The job was told to stop. Nothing was decided about the items it held: they stay where they were. */
export class AgentStorePreparationInterrupted extends Error {
  constructor() {
    super('Agent Store preparation was interrupted')
    this.name = 'AgentStorePreparationInterrupted'
  }
}

/** The call's own outcome, or the signal's abort if that comes first; the listener goes once either settles. */
const untilAborted = <T>(call: Promise<T>, signal: AbortSignal): Promise<T> => new Promise<T>((resolve, reject) => {
  const abort = (): void => reject(signal.reason ?? new Error('aborted'))
  if (signal.aborted) {
    abort()
  } else {
    signal.addEventListener('abort', abort, { once: true })
  }
  call.then(
    (value) => {
      signal.removeEventListener('abort', abort)
      resolve(value)
    },
    (error: unknown) => {
      signal.removeEventListener('abort', abort)
      reject(error)
    },
  )
})

/**
 * One model call under its own timeout. The answer's text, or null when the
 * call failed or timed out; a call the job's signal stopped throws
 * `AgentStorePreparationInterrupted` instead, because that is not the model's
 * failure and must not leave anything unprepared. The timeout holds even if
 * the call ignores its signal.
 */
export const callAgentStoreModel = async (
  request: Omit<AgentStoreModelRequest, 'signal'>,
  options: AgentStoreModelOptions,
): Promise<string | null> => {
  if (options.signal?.aborted) throw new AgentStorePreparationInterrupted()
  // AbortSignal.timeout uses an unreferenced timer. A pending call must own
  // its deadline even when the provider holds no socket or other event-loop handle.
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(new DOMException('Model call timed out', 'TimeoutError')),
    options.timeoutMs ?? AGENT_STORE_MODEL_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal
  try {
    return await untilAborted(options.call({ ...request, signal }), signal)
  } catch {
    if (options.signal?.aborted) throw new AgentStorePreparationInterrupted()
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The answer as JSON, or null. Strict: one JSON value and nothing else — a
 * single surrounding Markdown code fence is the one wrapping tolerated, since
 * it adds no content.
 */
export const parseModelJson = (answer: string): unknown => {
  const trimmed = answer.trim()
  const fenced = /^```[A-Za-z]*\n([\s\S]*)\n```$/u.exec(trimmed)
  try {
    return JSON.parse(fenced?.[1] ?? trimmed) as unknown
  } catch {
    return null
  }
}

/**
 * Runs every task, at most `limit` at once, and returns their results in task
 * order. After a task throws no new one starts, and the first error is thrown
 * only once every running task has finished — nothing is still writing when
 * the caller hears of it.
 */
export const runBounded = async <T>(tasks: ReadonlyArray<() => Promise<T>>, limit: number): Promise<T[]> => {
  const results: T[] = new Array<T>(tasks.length)
  const state: { next: number; failure: { error: unknown } | null } = { failure: null, next: 0 }
  const lane = async (): Promise<void> => {
    while (state.failure === null && state.next < tasks.length) {
      const index = state.next
      state.next += 1
      try {
        results[index] = await tasks[index]!()
      } catch (error) {
        state.failure ??= { error }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), tasks.length) }, lane))
  if (state.failure) throw state.failure.error
  return results
}

/**
 * One call over a batch, then one more over the entries that came back
 * missing, duplicated or invalid — the batch's one retry. `read` accepts
 * entries from a parsed answer by id, never by position. An entry accepted by
 * neither call is null: the model did not prepare it.
 */
export const callWithOneRetry = async <E extends { key: string }, R>(
  entries: readonly E[],
  build: (entries: readonly E[]) => Omit<AgentStoreModelRequest, 'signal'>,
  read: (answer: unknown, entries: readonly E[]) => ReadonlyMap<string, R>,
  options: AgentStoreModelOptions,
): Promise<Map<string, R | null>> => {
  const accepted = new Map<string, R | null>()
  let waiting = [...entries]
  for (let attempt = 0; attempt < 2 && waiting.length > 0; attempt += 1) {
    const answer = await callAgentStoreModel(build(waiting), options)
    const taken = answer === null ? new Map<string, R>() : read(parseModelJson(answer), waiting)
    for (const [key, value] of taken) accepted.set(key, value)
    waiting = waiting.filter((entry) => !taken.has(entry.key))
  }
  for (const entry of waiting) accepted.set(entry.key, null)
  return accepted
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const NUL = '\u0000'

/**
 * Text Postgres can hold: no lone surrogate, no NUL. An answer that decodes to
 * either is malformed — a model writing text never produces one — and is
 * refused like any other malformed answer rather than repaired.
 */
export const isStorableText = (text: string): boolean => !LONE_SURROGATE.test(text) && !text.includes(NUL)

/** At most `limit` code points, never half a surrogate pair. */
export const truncateCodePoints = (text: string, limit: number): string => {
  const points = Array.from(text)
  return points.length <= limit ? text : points.slice(0, limit).join('')
}

/** The answer's entries by id; an id given twice is no answer for either. */
export const answerEntriesById = (answer: unknown, field: string): Map<string, Record<string, unknown>> => {
  const byId = new Map<string, Record<string, unknown>>()
  const twice = new Set<string>()
  const list = answer !== null && typeof answer === 'object' ? (answer as Record<string, unknown>)[field] : undefined
  if (!Array.isArray(list)) return byId
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue
    const id = (entry as Record<string, unknown>).id
    if (typeof id !== 'string') continue
    if (byId.has(id)) twice.add(id)
    byId.set(id, entry as Record<string, unknown>)
  }
  for (const id of twice) byId.delete(id)
  return byId
}

/** Groups items into calls: at most `maxItems` and `maxCharacters` per call, an item too large for one alone. */
export const packIntoBatches = <T>(
  items: readonly T[],
  size: (item: T) => number,
  limits: { maxItems: number; maxCharacters: number },
): T[][] => {
  const batches: T[][] = []
  let current: T[] = []
  let characters = 0
  for (const item of items) {
    const itemSize = size(item)
    if (current.length > 0 && (current.length >= limits.maxItems || characters + itemSize > limits.maxCharacters)) {
      batches.push(current)
      current = []
      characters = 0
    }
    current.push(item)
    characters += itemSize
  }
  if (current.length > 0) batches.push(current)
  return batches
}
