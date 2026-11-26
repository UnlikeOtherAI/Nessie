import { z } from 'zod'
import { FinanceDraftContentSchema, FinanceDraftWriteSchema, FinanceDraftDeleteSchema,
  FinanceDraftPartySchema, FinanceClientRefSchema, type FinanceDraftContent, type FinanceClientRef } from '@nessie/schemas'
import { sameFinanceReference } from '../finance-clients/model'

const Text = z.string().max(4000)
export const DraftLineBufferSchema = z.object({ id: z.string().min(1).max(200), description: Text,
  quantity: Text, unitPrice: Text, discountPercent: Text, mode: z.enum(['', 'none', 'exclusive', 'inclusive']),
  components: z.array(z.object({ id: z.string().min(1).max(200), rate: Text }).strict()).max(10) }).strict()
export type DraftLineBuffer = z.infer<typeof DraftLineBufferSchema>
export const DraftAttemptSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('put'), body: FinanceDraftWriteSchema }).strict(),
  z.object({ method: z.literal('delete'), body: FinanceDraftDeleteSchema }).strict(),
])
export type DraftAttempt = z.infer<typeof DraftAttemptSchema>
export const DraftBufferSchema = z.object({ version: z.literal(1), draftId: z.string().uuid(),
  clientIntent: FinanceClientRefSchema.nullable().default(null),
  revision: z.number().int().nonnegative(), isNew: z.boolean(), base: FinanceDraftContentSchema.nullable(),
  edits: z.record(Text), lines: z.array(DraftLineBufferSchema).max(1000).nullable(),
  attempt: DraftAttemptSchema.nullable() }).strict()
export type DraftBuffer = z.infer<typeof DraftBufferSchema>
export const emptyBuffer = (draftId: string, isNew = false): DraftBuffer => ({ version: 1,
  draftId, clientIntent: null, revision: 0, isNew, base: null, edits: {}, lines: null, attempt: null })
export const entered = <T,>(value: T) => ({ value, source: { kind: 'entered' as const } })
export const emptyContent = (billTo: z.infer<typeof FinanceDraftPartySchema>): FinanceDraftContent => ({
  schemaVersion: 1, billTo, payer: null, deliveryContact: null, serviceLocation: null,
  issuerIntent: {}, currency: null, issueDate: null, dueDate: null, terms: null, lines: [], evidence: [],
})
export const draftPath = (id: string) => '/finance/live/drafts/' + encodeURIComponent(id)
export const draftFilterPath = (reference: FinanceClientRef) => '/finance/live/drafts?' + new URLSearchParams({
  authorityBindingId: reference.authorityBindingId, nativeObjectId: reference.nativeObjectId,
  nativeRecordId: reference.nativeRecordId,
})
const editablePaths = new Set([
  'currency', 'issueDate', 'dueDate', 'terms', 'deliveryContact.name', 'deliveryContact.email', 'deliveryContact.phone',
  ...['billTo.commercial', 'payer.commercial', 'issuerIntent'].flatMap(owner =>
    ['legalName', 'registration', 'taxIdentifier'].map(key => owner + '.' + key)),
  ...['billTo.commercial', 'payer.commercial', 'issuerIntent', 'serviceLocation'].flatMap(owner =>
    ['line1', 'line2', 'locality', 'region', 'postalCode', 'countryCode'].map(key => owner + '.address.' + key)),
])
export const sameAttempt = (a: DraftAttempt, b: DraftAttempt): boolean => JSON.stringify(a) === JSON.stringify(b)
export const reviveBuffer = (stored: unknown, draftId: string, organizationId?: string,
  teamId?: string): DraftBuffer | null => {
  const result = DraftBufferSchema.safeParse(stored)
  if (!result.success || result.data.draftId !== draftId) return null
  const buffer = result.data
  if (Object.keys(buffer.edits).some(path => !editablePaths.has(path))) return null
  const contents = [buffer.base, buffer.attempt?.method === 'put' ? buffer.attempt.body.content : null]
  if (buffer.attempt && buffer.attempt.body.draftId !== draftId) return null
  if (buffer.clientIntent && (buffer.clientIntent.organizationId !== organizationId
    || buffer.clientIntent.teamId !== teamId)) return null
  if (contents.some(content => content && (content.billTo.reference.organizationId !== organizationId
    || content.billTo.reference.teamId !== teamId))) return null
  return buffer
}
export const lineBuffer = (line: FinanceDraftContent['lines'][number]): DraftLineBuffer => ({ id: line.lineId,
  description: line.description.value, quantity: line.quantity.value, unitPrice: line.unitPrice.value,
  discountPercent: line.discountPercent.value, mode: line.tax.value.mode,
  components: line.tax.value.mode === 'none' ? [] : line.tax.value.components.map(c => ({ id: c.componentId, rate: c.ratePercent })),
})
export const newLine = (): DraftLineBuffer => ({ id: crypto.randomUUID(), description: '', quantity: '',
  unitPrice: '', discountPercent: '', mode: '', components: [] })
export const commercialFields = ['legalName', 'registration', 'taxIdentifier'] as const
export const addressFields = ['line1', 'line2', 'locality', 'region', 'postalCode', 'countryCode'] as const
export const pathValue = (root: unknown, path: string): unknown => path.split('.').reduce<unknown>((value, key) =>
  value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, root)
export const fieldText = (buffer: DraftBuffer, path: string): string => {
  if (Object.hasOwn(buffer.edits, path)) return buffer.edits[path] ?? ''
  const value = pathValue(buffer.base, path)
  return value && typeof value === 'object' && 'value' in value ? String(value.value) : ''
}
const setPath = (root: Record<string, unknown>, path: string, value: unknown) => {
  const keys = path.split('.'); const last = keys.pop()!
  let parent = root
  for (const key of keys) {
    if (!parent[key] || typeof parent[key] !== 'object') parent[key] = {}
    parent = parent[key] as Record<string, unknown>
  }
  if (value === undefined) delete parent[last]
  else parent[last] = value
}
/** Build the whole intent or refuse it. Never omit an incomplete line to make a save pass. */
export const inspectDraftContent = (buffer: DraftBuffer) => {
  if (!buffer.base) return { content: null, issues: [] }
  const content = structuredClone(buffer.base)
  const root = content as unknown as Record<string, unknown>
  for (const [path, value] of Object.entries(buffer.edits)) {
    if (!editablePaths.has(path)) return { content: null, issues: [{ path: [], code: 'custom' as const }] }
    if (path.includes('.address.') || path.startsWith('serviceLocation.')) continue
    const old = pathValue(content, path)
    const retained = old && typeof old === 'object' && 'value' in old && old.value === value
    setPath(root, path, retained ? old : value === ''
      ? ['currency', 'issueDate', 'dueDate', 'terms'].includes(path) ? null : undefined : entered(value))
  }
  for (const owner of ['billTo.commercial', 'payer.commercial', 'issuerIntent', 'serviceLocation']) {
    if (!Object.keys(buffer.edits).some(key => key.startsWith(owner + '.address.'))) continue
    const original = pathValue(content, owner + '.address') as Record<string, unknown> | undefined
    const address: Record<string, unknown> = structuredClone(original ?? {})
    const text = (key: string) => {
      const edit = buffer.edits[owner + '.address.' + key]
      return edit === undefined ? undefined : edit
    }
    const lines = original?.lines as Array<{ value: string; source: unknown }> | undefined
    const first = text('line1'); const second = text('line2')
    if (first !== undefined || second !== undefined) address.lines = [first ?? lines?.[0]?.value ?? '',
      second ?? lines?.[1]?.value ?? ''].flatMap((value, index) => value ? [lines?.[index]?.value === value
        ? lines[index] : entered(value)] : [])
    for (const key of ['locality', 'region', 'postalCode', 'countryCode']) {
      const value = text(key)
      if (value !== undefined) { if (value) { const old = address[key] as { value?: string } | undefined
        address[key] = old?.value === value ? old : entered(value) } else delete address[key] }
    }
    const has = Object.values(address).some(value => Array.isArray(value) ? value.length : Boolean(value))
    setPath(root, owner + '.address', has ? address : undefined)
    if (owner === 'serviceLocation' && !has) content.serviceLocation = null
  }
  if (buffer.lines) content.lines = buffer.lines.map(line => {
    const original = buffer.base?.lines.find(candidate => candidate.lineId === line.id)
    const keep = <T,>(key: 'description' | 'quantity' | 'unitPrice' | 'discountPercent' | 'tax', value: T) =>
      original && JSON.stringify(original[key].value) === JSON.stringify(value) ? original[key] : entered(value)
    const tax = line.mode === 'none' ? { mode: 'none' } : { mode: line.mode,
      components: line.components.map(c => ({ componentId: c.id, ratePercent: c.rate })) }
    return { lineId: line.id, description: keep('description', line.description), quantity: keep('quantity', line.quantity),
      unitPrice: keep('unitPrice', line.unitPrice), discountPercent: keep('discountPercent', line.discountPercent),
      tax: keep('tax', tax) } as FinanceDraftContent['lines'][number]
  })
  const parsed = FinanceDraftContentSchema.safeParse(content)
  return parsed.success ? { content: parsed.data, issues: [] } : { content: null, issues: parsed.error.issues }
}
export const buildDraftContent = (buffer: DraftBuffer): FinanceDraftContent | null =>
  inspectDraftContent(buffer).content
export const replaceParty = (buffer: DraftBuffer, slot: 'billTo' | 'payer' | 'deliveryContact',
  party: FinanceDraftContent['billTo'] | null): DraftBuffer => {
  if (!buffer.base) return slot === 'billTo' && party ? { ...buffer, base: emptyContent(party) } : buffer
  const previous = buffer.base[slot]
  if (previous && party && sameFinanceReference(previous.reference, party.reference)) return buffer
  const base = structuredClone(buffer.base)
  if (slot === 'billTo') { if (!party) return buffer; base.billTo = party }
  else if (slot === 'payer') base.payer = party
  else base.deliveryContact = party?.role === 'person' ? { role: 'person', reference: party.reference } : null
  return { ...buffer, base, edits: Object.fromEntries(Object.entries(buffer.edits).filter(([key]) => !key.startsWith(slot + '.'))) }
}
