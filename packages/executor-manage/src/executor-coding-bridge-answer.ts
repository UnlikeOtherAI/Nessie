/**
 * How a coding-sessions bridge call came back, read from the command's result
 * document: the bridge answers one text item holding JSON, and `{code,
 * message}` with `isError` when it refuses. The worker presents this to the
 * model (`coding-session-presentation.ts`); the API reads a Dev start's
 * outcome from it (`executor-session-start.ts`). One reading for both.
 */
export type CodingBridgeAnswer =
  /** The bridge answered: its JSON body. */
  | { body: Record<string, unknown>; document: Record<string, unknown>; kind: 'answer' }
  /** The bridge refused, with its own code and fixed text. */
  | { beforeSpawn?: boolean; code: string; document: Record<string, unknown>; kind: 'bridge_error'; message: string }
  /** The daemon or the lane refused before the bridge answered. */
  | { document: Record<string, unknown>; kind: 'refusal' }
  /** Not a result document at all: the toolset's own plain-text answer. */
  | { kind: 'text' }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const parseObject = (text: unknown): Record<string, unknown> | null => {
  if (typeof text !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const parseCodingBridgeDocument = (document: Record<string, unknown> | null): CodingBridgeAnswer => {
  if (!document) return { kind: 'text' }
  const first: unknown = Array.isArray(document.content) ? document.content[0] : undefined
  const body = isRecord(first) && first.type === 'text' ? parseObject(first.text) : null
  if (!body) return { document, kind: 'refusal' }
  if (document.isError === true) {
    return {
      code: typeof body.code === 'string' ? body.code : 'coding_session_unavailable',
      document,
      kind: 'bridge_error',
      ...(body.startPhase === 'refused_before_spawn' ? { beforeSpawn: true } : {}),
      message: typeof body.message === 'string' ? body.message : 'The coding-sessions bridge refused the call.',
    }
  }
  return { body, document, kind: 'answer' }
}

/** The same reading of a dispatch result's `output`, which is the document as JSON text. */
export const parseCodingBridgeOutput = (output: unknown): CodingBridgeAnswer =>
  parseCodingBridgeDocument(parseObject(output))
