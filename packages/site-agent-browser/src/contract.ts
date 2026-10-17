/** The browser wire is private to Nessie. It is never an agent-facing tool schema. */
export const SITE_AGENT_PROTOCOL = 'nessie.browser.v1' as const
export const MAX_SITE_AGENT_FRAME_BYTES = 64 * 1024

export type SiteAgentCommand =
  | { kind: 'inspect'; limit?: number }
  | { kind: 'click'; ref: string }
  | { kind: 'fill'; fields: { ref: string; value: string }[] }

export type SiteAgentResult = {
  status: 'observed' | 'dispatched' | 'failed' | 'outcome_unknown' | 'unsupported'
  value?: unknown
  error?: string
}

export type SiteAgentEnvelope = {
  protocol: typeof SITE_AGENT_PROTOCOL
  messageId: string
  type: string
  connectionId: string
  leaseEpoch: number
  documentId: string
  sequence: number
  operationId?: string
  attemptId?: string
  payload: unknown
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const readCommand = (value: unknown): SiteAgentCommand | null => {
  if (!isRecord(value)) return null
  if (value.kind === 'inspect') {
    const limit = value.limit
    return limit === undefined || (Number.isInteger(limit) && Number(limit) >= 1 && Number(limit) <= 200)
      ? { kind: 'inspect', ...(limit === undefined ? {} : { limit: Number(limit) }) } : null
  }
  if (value.kind === 'click' && typeof value.ref === 'string' && value.ref.length <= 80) {
    return { kind: 'click', ref: value.ref }
  }
  if (value.kind === 'fill' && Array.isArray(value.fields) && value.fields.length > 0
    && value.fields.length <= 10 && value.fields.every((field) => isRecord(field)
      && typeof field.ref === 'string' && field.ref.length <= 80
      && typeof field.value === 'string' && field.value.length <= 4_000)) {
    return { kind: 'fill', fields: value.fields as { ref: string; value: string }[] }
  }
  return null
}

export const readEnvelope = (raw: string): SiteAgentEnvelope | null => {
  if (new TextEncoder().encode(raw).length > MAX_SITE_AGENT_FRAME_BYTES) return null
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return null }
  if (!isRecord(parsed) || parsed.protocol !== SITE_AGENT_PROTOCOL
    || typeof parsed.messageId !== 'string' || parsed.messageId.length > 80
    || typeof parsed.type !== 'string' || parsed.type.length > 80
    || typeof parsed.connectionId !== 'string' || parsed.connectionId.length > 80
    || typeof parsed.documentId !== 'string' || parsed.documentId.length > 80
    || !Number.isSafeInteger(parsed.leaseEpoch) || Number(parsed.leaseEpoch) < 0
    || !Number.isSafeInteger(parsed.sequence) || Number(parsed.sequence) < 0) return null
  if (parsed.operationId !== undefined && (typeof parsed.operationId !== 'string'
    || parsed.operationId.length > 80)) return null
  if (parsed.attemptId !== undefined && (typeof parsed.attemptId !== 'string'
    || parsed.attemptId.length > 80)) return null
  return parsed as SiteAgentEnvelope
}
