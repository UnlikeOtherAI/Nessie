import { canonicalExecutorJson } from '@nessie/schemas'
import { financeNativeLegalRenderSource } from '../finance-native-core/rendering.js'
import { FinanceNativeRenderInputSchema, FinanceNativeRenderError, FINANCE_NATIVE_RENDER_LIMITS,
  FINANCE_NATIVE_RENDER_VERSION,
  type FinanceNativeRenderInput, type FinanceNativeRenderLayout } from './contract.js'
import { readFinanceNativeRenderLayout } from './validate.js'

const same = (a: unknown, b: unknown) => canonicalExecutorJson(a) === canonicalExecutorJson(b)
const fail = (): never => { throw new FinanceNativeRenderError('inconsistent_snapshot') }

/** The layout is derived from mandatory legal evidence, never from current issuer/CRM/draft data. */
export function financeNativeRenderLayout(raw: FinanceNativeRenderInput): FinanceNativeRenderLayout {
  if (raw?.renderVersion !== undefined && raw.renderVersion !== FINANCE_NATIVE_RENDER_VERSION) {
    throw new FinanceNativeRenderError('unsupported_version')
  }
  const parsed = FinanceNativeRenderInputSchema.safeParse(raw)
  if (!parsed.success) throw new FinanceNativeRenderError('invalid_input')
  const input: FinanceNativeRenderInput = JSON.parse(JSON.stringify(parsed.data))
  if (Buffer.byteLength(canonicalExecutorJson(input)) > FINANCE_NATIVE_RENDER_LIMITS.inputBytes) {
    throw new FinanceNativeRenderError('render_limit_exceeded')
  }
  let source
  try { source = financeNativeLegalRenderSource(input.legalSource.document, input.legalSource.legalEvidence) }
  catch { return fail() }
  if (!same(source.issuerCommercial, input.legalSource.issuerCommercial)) return fail()
  const d = source.document, rules = source.legalEvidence.rules
  const issue = rules.kind === 'invoice' ? rules.input : rules.input.original
  const facts = issue.facts
  if (d.seriesId !== rules.input.numbering.seriesId
    || (rules.kind === 'invoice' && d.issueDate !== rules.result.evidence.issueDate)
    || !same(d.economicDebtor, issue.draft.billTo.reference)) return fail()
  let content = structuredClone(d.content)
  let correction: FinanceNativeRenderLayout['correction'] = null
  if (rules.kind === 'credit') {
    if (d.kind !== 'credit' || d.originalInvoiceId !== rules.input.originalDocument.id
      || d.issueDate !== rules.input.issueDate || d.reason !== rules.input.reason
      || rules.result.correctionDate !== rules.input.eventDate
      || !same(d.content.billTo, issue.draft.billTo)
      || !same(d.calculation.lines, rules.result.lines)
      || d.calculation.netAmount !== rules.result.netAmount || d.calculation.taxAmount !== rules.result.taxAmount
      || d.calculation.grossAmount !== rules.result.grossAmount
      || d.calculation.currency !== issue.calculation.currency
      || d.calculation.policyVersion !== issue.calculation.policyVersion
      || d.calculation.currencyCatalogueVersion !== issue.calculation.currencyCatalogueVersion) return fail()
    const originals = new Map(issue.draft.lines.map(line => [line.lineId, line]))
    content = { ...structuredClone(issue.draft), issueDate: d.content.issueDate, dueDate: null,
      lines: d.calculation.lines.map(line => {
        const original = originals.get(line.lineId)
        if (!original) return fail()
        return structuredClone(original)
      }) }
    correction = { original: { documentId: rules.input.originalDocument.id, documentVersion: 1,
      number: rules.input.originalDocument.number, issueDate: rules.input.originalDocument.issueDate,
      issuer: issue.issuer.reference, accepted: issue.calculation }, reason: rules.input.reason,
    eventDate: rules.input.eventDate,
    lines: d.calculation.lines.map(line => ({ creditLineId: line.lineId, originalLineId: line.lineId })) }
  }
  const statements = rules.kind === 'invoice'
    ? [...(rules.result.evidence.mandatoryStatements ?? [])]
    : [...(rules.result.creditMandatoryStatements
      ?? (rules.result.evidence.mandatoryStatements ?? []).filter(s => !s.startsWith('Statutory VAT equivalent')))]
  return readFinanceNativeRenderLayout({
    renderVersion: input.renderVersion,
    locale: input.locale,
    document: { documentId: d.id, documentVersion: 1, kind: d.kind === 'invoice' ? 'invoice' : 'credit_note',
      number: d.number, issueDate: d.issueDate, supplyDate: facts.supplyDate, taxPointDate: facts.taxPointDate },
    content, accepted: d.calculation, issuer: rules.kind === 'credit' ? issue.issuer : d.issuerConfiguration,
    issuerCommercial: source.issuerCommercial,
    ...(input.legalSource.appearance !== undefined ? { appearance: input.legalSource.appearance } : {}),
    acceptedText: { title: null, statements },
    correction,
  })
}
