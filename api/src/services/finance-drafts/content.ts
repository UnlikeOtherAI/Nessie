import { canonicalExecutorJson, FINANCE_MONEY_POLICY_VERSION,
  type FinanceDraftContent, type FinanceClientRef, type FinanceClientResolution,
  type FinanceDraftSource } from '@nessie/schemas'
import { calculateFinanceInvoice } from '../finance-money/index.js'
import { draftFailure } from './errors.js'

export type DraftField = { value: unknown; source: FinanceDraftSource }
export const financeDraftFields = (content: FinanceDraftContent) => {
  const fields: Array<{ path: string; field: DraftField }> = []
  const visit = (value: unknown, path: string) => {
    if (!value || typeof value !== 'object') return
    if ('value' in value && 'source' in value) { fields.push({ path, field: value as DraftField }); return }
    for (const [key, entry] of Object.entries(value)) visit(entry, path + '/' + key)
  }
  visit(content, '')
  return fields
}
export const financeDraftParties = (content: FinanceDraftContent) =>
  [content.billTo, content.deliveryContact, content.payer].filter(party => party !== null)
export const financeDraftReferenceKey = (ref: FinanceClientRef) => canonicalExecutorJson(ref)
export const financeDraftCalculation = (content: FinanceDraftContent) => {
  const preview = content.currency && content.lines.length ? calculateFinanceInvoice({
    policyVersion: FINANCE_MONEY_POLICY_VERSION, currency: content.currency.value,
    lines: content.lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.value,
      unitPrice: line.unitPrice.value, discountPercent: line.discountPercent.value, tax: line.tax.value })),
  }) : null
  const reasons: Array<'jurisdiction_rules_unavailable' | 'issuer_incomplete' | 'bill_to_incomplete'
    | 'currency_missing' | 'lines_missing'> = ['jurisdiction_rules_unavailable']
  if (!content.issuerIntent.legalName || !content.issuerIntent.address) reasons.push('issuer_incomplete')
  if (!content.billTo.commercial.legalName || !content.billTo.commercial.address) reasons.push('bill_to_incomplete')
  if (!content.currency) reasons.push('currency_missing')
  if (!content.lines.length) reasons.push('lines_missing')
  return { preview, validation: { issueReadiness: 'unavailable' as const, reasons, obligation: false as const } }
}
/** CRM-origin copies are limited to the canonical viewer projection. Historic unchanged copies remain evidence. */
export const acceptFinanceDraftSources = (content: FinanceDraftContent, previous: FinanceDraftContent | null,
  resolutions: Map<string, FinanceClientResolution>) => {
  const prior = new Map(previous ? financeDraftFields(previous).map(({ path, field }) => [path, field]) : [])
  const fileIds = new Set(content.evidence.map(file => file.attachmentId))
  for (const { path, field } of financeDraftFields(content)) {
    if (field.source.kind === 'file' && !fileIds.has(field.source.attachmentId))
      draftFailure(400, 'FINANCE_DRAFT_SOURCE_FILE_REQUIRED')
    if (field.source.kind !== 'crm') continue
    const source = field.source
    // Only party commercial names and the explicit delivery person's name/email/phone are CRM-copyable.
    const namePath = path === '/billTo/commercial/legalName' || path === '/payer/commercial/legalName'
      || path === '/deliveryContact/name'
    const contactPath = path === '/deliveryContact/email' || path === '/deliveryContact/phone'
    const expectedParty = path.startsWith('/billTo/') ? content.billTo
      : path.startsWith('/payer/') ? content.payer : content.deliveryContact
    if ((!namePath && !contactPath) || !expectedParty
      || financeDraftReferenceKey(expectedParty.reference) !== financeDraftReferenceKey(source.reference))
      draftFailure(400, 'FINANCE_DRAFT_SOURCE_FIELD_UNSUPPORTED')
    if (canonicalExecutorJson(prior.get(path) ?? null) === canonicalExecutorJson(field)) continue
    const resolved = resolutions.get(financeDraftReferenceKey(source.reference))
    if (!resolved || resolved.provenance.authorityVersion !== source.authorityVersion
      || resolved.client.schemaVersion !== source.schemaVersion
      || resolved.client.recordVersion !== source.recordVersion)
      draftFailure(409, 'FINANCE_DRAFT_SOURCE_CHANGED')
    const current = resolved!
    const value = namePath && source.fieldKey === 'displayName' ? current.client.displayName
      : contactPath ? current.client.contactFields.find(candidate => candidate.key === source.fieldKey
        && candidate.type === (path.endsWith('/email') ? 'email' : 'phone'))?.value : undefined
    if (value === null || value === undefined
      || !(Array.isArray(value) ? value.includes(field.value as string) : value === field.value))
      draftFailure(403, 'FINANCE_DRAFT_SOURCE_FIELD_DENIED')
    field.source = { ...source, observedAt: current.provenance.observedAt }
  }
  return content
}
