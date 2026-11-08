/** Metadata envelopes only. Original T3 requests/results keep their original codecs. */
export class T3BrokerError extends Error {
  constructor(readonly code: string, readonly status = 409) {
    super(code)
    this.name = 'T3BrokerError'
  }
}

export function requireT3(condition: unknown, code: string): asserts condition {
  if (!condition) throw new T3BrokerError(code)
}

export function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  requireT3(value !== null && typeof value === 'object' && !Array.isArray(value), 'T3_INVALID_ENVELOPE')
  const row = value as Record<string, unknown>
  requireT3(Object.keys(row).every(key => keys.includes(key)), 'T3_UNKNOWN_FIELD')
  return row
}

export function text(value: unknown, maximum = 512): string {
  requireT3(typeof value === 'string' && value.length > 0 && value.length <= maximum
    && value === value.trim(), 'T3_INVALID_REFERENCE')
  return value
}

export function decimal(value: unknown): string {
  const result = text(value, 19)
  requireT3(/^(0|[1-9][0-9]*)$/u.test(result) && BigInt(result) <= 9223372036854775807n,
    'T3_INVALID_SEQUENCE')
  return result
}

export const signedFields = ['executorId', 'connectionEpoch', 'observedAt', 'signature'] as const

export function signed(row: Record<string, unknown>) {
  const executorId = text(row.executorId, 36)
  requireT3(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(executorId),
    'T3_INVALID_EXECUTOR')
  const observedAt = text(row.observedAt, 32)
  requireT3(Number.isFinite(Date.parse(observedAt)), 'T3_INVALID_OBSERVED_AT')
  return { executorId, connectionEpoch: decimal(row.connectionEpoch), observedAt,
    signature: text(row.signature, 128) }
}
