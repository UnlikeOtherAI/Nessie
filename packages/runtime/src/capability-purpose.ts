import { CapabilityPurposeDescriptorSchema, type CapabilityPurposeDescriptor } from '@nessie/schemas'

export type PurposeOperation = { name: string; description?: string; inputSchema?: unknown }
const bounded = (text: string, max = 560): string => text.length > max ? `${text.slice(0, max - 3)}...` : text

/** Stable schema ordering for descriptor versions, independent of installation identity. */
export const purposeCatalogueRevision = (operations: readonly PurposeOperation[]): string => {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonical(item)]))
  }
  const text = JSON.stringify(canonical([...operations].sort((a, b) => a.name.localeCompare(b.name))))
  let hash = 2_166_136_261
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 16_777_619)
  return `catalogue-v1:${(hash >>> 0).toString(16)}`
}

/** Installation sync can prepare a factual candidate without a router or a model call. */
export const preparePurposeCandidate = (operations: readonly PurposeOperation[]): CapabilityPurposeDescriptor => ({
  version: 1, catalogueRevision: purposeCatalogueRevision(operations), status: 'candidate',
  outcomes: operations.slice(0, 8).map((operation) => bounded(operation.description || operation.name, 300)),
  objectsAndActions: [], entryReads: [], limits: ['Purpose metadata has not been validated.'], compositions: [],
})

/** Only validated, current metadata is rendered; missing metadata leaves factual discovery intact. */
export const capabilityPurposeBrief = (
  metadata: unknown, catalogueRevision: string | undefined, permitted: readonly PurposeOperation[],
): string => {
  const parsed = CapabilityPurposeDescriptorSchema.safeParse(metadata)
  if (parsed.success && parsed.data.status === 'validated'
    && catalogueRevision === parsed.data.catalogueRevision) {
    return bounded(`Source-labelled capability data: ${parsed.data.outcomes.join('; ')}. `
      + (parsed.data.limits.length ? `Limits: ${parsed.data.limits.join('; ')}.` : ''))
  }
  return bounded('Purpose metadata unavailable or unvalidated. Offered operations: '
    + [...permitted].sort((a, b) => a.name.localeCompare(b.name))
      .map((operation) => `${operation.name}: ${operation.description || 'No operation description supplied.'}`).join('; '))
}
