import type { Prisma } from '@prisma/client'
import { FINANCE_CURRENCY_PRECISION } from '@nessie/schemas'
import { FinanceNativeDocumentEvidenceSchema, FinanceNativeIssuerCommercialProfileSchema,
  FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema,
  type FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeCorrectionRuleInputSchema, FinanceNativeIssueRuleInputSchema,
  type FinanceNativeCommercialFacts, type FinanceNativeCorrectionRuleInput,
  type FinanceNativeRuleContext } from '@nessie/schemas/finance-native-rules'
import { evaluateFinanceNativeCorrectionRules, evaluateFinanceNativeIssueRules, financeNativeCreditRefusal,
  financeNativeInvoiceRefusal } from '../finance-native-rules/index.js'
import { canonicalFinanceNativeJson, financeNativeHash } from './commitment.js'
import { refuseFinanceNativeCore as refuse, refuseFinanceNativeRules } from './errors.js'
import { requireFinanceNativeIssuerVersion } from './issuer.js'
import type { FinanceNativeTransaction } from './transaction.js'

const same = (a: unknown, b: unknown) => canonicalFinanceNativeJson(a) === canonicalFinanceNativeJson(b)
export const financeNativeRuleContext = (context: FinanceNativeTransaction): FinanceNativeRuleContext => {
  const type = context.actor.actor.actorType
  if (type === 'service') return refuse('scope_not_found')
  const agentId = context.actor.actionContext.agentId ?? (type === 'agent' ? context.actor.actor.actorId : undefined)
  return { organizationId: context.organizationId, teamId: context.teamId, operationId: context.operationId,
    actor: { type: agentId ? 'agent' : 'user', id: agentId ?? context.actor.actor.actorId } }
}
const preparation = { kind: 'accepted_commercial_content', customerAvailability: 'not_evidenced' } as const
const profileKeys = ['legalForm', 'issuerEstablishedCountryCode', 'territory', 'regime', 'vatStatus',
  'vatStatusValidFrom', 'vatStatusValidThrough', 'issuerContact', 'czechRegisterEntry',
  'accountingResponsibilityReference', 'ukTaxPointBasis'] as const
const checkProfile = (raw: unknown, facts: FinanceNativeCommercialFacts) => {
  const profile = FinanceNativeIssuerCommercialProfileSchema.parse(raw)
  if (profileKeys.some(key => !Object.hasOwn(profile, key))) return refuse('incomplete_issuer_profile')
  if (profileKeys.some(key => !same(profile[key], facts[key]))) return refuse('evidence_mismatch')
  if (Object.hasOwn(profile, 'statutoryDisclosures')
    && !same(profile.statutoryDisclosures ?? null, facts.statutoryDisclosures ?? null)) {
    return refuse('evidence_mismatch')
  }
  if ((profile.enterpriseSizeTier ?? null) !== (facts.enterpriseSizeTier ?? null)) {
    return refuse('evidence_mismatch')
  }
  if ((profile.ukVatFxMethod ?? null) !== (facts.ukVatFxMethod ?? null)) {
    return refuse('evidence_mismatch')
  }
}
const seal = (value: Omit<FinanceNativeDocumentEvidence, 'evidenceHash'>): FinanceNativeDocumentEvidence =>
  FinanceNativeDocumentEvidenceSchema.parse({ ...value, evidenceHash: financeNativeHash(value) })
export const verifyFinanceNativeDocumentEvidence = (raw: unknown): FinanceNativeDocumentEvidence => {
  const parsed = FinanceNativeDocumentEvidenceSchema.parse(raw)
  const { evidenceHash, ...body } = parsed
  if (financeNativeHash(body) !== evidenceHash) return refuse('evidence_mismatch')
  return parsed
}

/** Called in the writer's locked preparation, using exact source-admitted input. This grants no effect. */
export const prepareFinanceNativeIssueEvidence = async (context: FinanceNativeTransaction,
  documentId: string, raw: unknown): Promise<FinanceNativeDocumentEvidence> => {
  const input = FinanceNativeIssueRuleInputSchema.parse(raw)
  const command = FinanceNativeInvoiceCommitSchema.parse(context.command)
  if (context.action !== 'invoice.prepare' || command.ledgerId !== context.ledgerId
    || !same(command.facts, input.facts) || !same(command.issuer, input.issuer.reference)
    || command.seriesId !== input.numbering.seriesId || command.issuer.issuerId !== input.numbering.issuerId)
    return refuse('evidence_mismatch')
  const ledger = await context.tx.financeNativeLedger.findFirst({
    where: { id: context.ledgerId, organizationId: context.organizationId, teamId: context.teamId },
    select: { entityKey: true },
  })
  if (!ledger) return refuse('scope_not_found')
  const draft = await context.tx.financeDraft.findFirst({ where: { id: command.draftId,
    organizationId: context.organizationId, teamId: context.teamId, entityKey: ledger.entityKey,
    revision: command.expectedDraftRevision, deletedAt: null } })
  const event = await context.tx.financeDraftEvent.findFirst({ where: { draftId: command.draftId,
    organizationId: context.organizationId, teamId: context.teamId, revision: command.expectedDraftRevision,
    contentHash: command.expectedDraftHash } })
  if (!draft || !event) return refuse('stale_draft')
  if (!same((event.content as { content: unknown }).content, input.draft)
    || !same(draft.preview, input.calculation)) return refuse('evidence_mismatch')
  if (!same(input.context, financeNativeRuleContext(context))) return refuse('evidence_mismatch')
  const version = await requireFinanceNativeIssuerVersion(context, input.issuer.reference)
  if (!same(version.configuration, input.issuer)) return refuse('evidence_mismatch')
  if (version.commercialProfile === null) return refuse('incomplete_issuer_profile')
  checkProfile(version.commercialProfile, input.facts)
  const result = evaluateFinanceNativeIssueRules(input)
  if (result.status !== 'accepted') return refuseFinanceNativeRules(financeNativeInvoiceRefusal(input, result.failures))
  return seal({ documentId, operationId: context.operationId, rules: { kind: 'invoice', input, result },
    minimumRetainThrough: result.evidence.minimumRetainThrough, legalHold: result.evidence.legalHold, preparation })
}
const units = (value: string): bigint => {
  const [whole = '0', fraction = ''] = value.split('.')
  if (!/^[0-9]+$/.test(whole) || !/^[0-9]{0,3}$/.test(fraction)) return refuse('evidence_mismatch')
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'))
}
const amount = (value: bigint, precision: number): string => {
  const text = (value / 1000n).toString()
  return precision === 0 ? text : text + '.' + (value % 1000n).toString().padStart(3, '0').slice(0, precision)
}
/** Exact current correction components, under the owning ledger lock, never a current CRM association. */
export const readFinanceNativeCorrectionState = async (context: FinanceNativeTransaction, originalInvoiceId: string)
: Promise<FinanceNativeCorrectionRuleInput['priorCredits']> => {
  const original = await context.tx.financeNativeDocument.findFirst({
    where: { ledgerId: context.ledgerId, id: originalInvoiceId, kind: 'invoice', legalFinalization: { isNot: null } },
  })
  if (!original) return refuse('scope_not_found')
  const components = await context.tx.financeNativeDocumentComponent.findMany({
    where: { ledgerId: context.ledgerId, documentId: original.id },
  })
  const credited = await context.tx.financeNativeDocumentComponent.findMany({
    where: { ledgerId: context.ledgerId, document: { ledgerId: context.ledgerId, originalInvoiceId: original.id,
      legalFinalization: { isNot: null } } },
  })
  const precision = FINANCE_CURRENCY_PRECISION[original.currency as keyof typeof FINANCE_CURRENCY_PRECISION]
  if (precision === undefined) return refuse('evidence_mismatch')
  const consumed = (lineId: string, kind: string, componentId: string) => amount(credited
    .filter(row => row.lineId === lineId && row.kind === kind && row.componentId === componentId)
    .reduce((sum, row) => sum + units(row.amount.toString()), 0n), precision)
  return components.filter(row => row.kind === 'net').sort((a, b) => a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0).map(net => ({
    lineId: net.lineId, netAmount: consumed(net.lineId, 'net', ''),
    taxComponents: components.filter(row => row.lineId === net.lineId && row.kind === 'tax')
      .sort((a, b) => a.componentId < b.componentId ? -1 : a.componentId > b.componentId ? 1 : 0)
      .map(tax => ({ componentId: tax.componentId, amount: consumed(net.lineId, 'tax', tax.componentId) })),
  }))
}
export const prepareFinanceNativeCorrectionEvidence = async (context: FinanceNativeTransaction,
  documentId: string, raw: unknown): Promise<FinanceNativeDocumentEvidence> => {
  const input = FinanceNativeCorrectionRuleInputSchema.parse(raw)
  const command = FinanceNativeCreditCommitSchema.parse(context.command)
  if (context.action !== 'credit.prepare' || command.ledgerId !== context.ledgerId
    || command.originalInvoiceId !== input.originalDocument.id || command.reason !== input.reason
    || command.issueDate !== input.issueDate || !same(command.lines, input.lines)
    || command.seriesId !== input.numbering.seriesId || command.issuer.issuerId !== input.numbering.issuerId
    || (Object.keys(command.correction) as Array<keyof typeof command.correction>)
      .some(key => !same(command.correction[key], input[key]))) return refuse('evidence_mismatch')
  await requireFinanceNativeIssuerVersion(context, command.issuer)
  const lastCorrection = await context.tx.financeNativeEvent.findFirst({
    where: { ledgerId: context.ledgerId, kind: 'credit.issue',
      operation: { legalFinalization: { document: { originalInvoiceId: command.originalInvoiceId } } } }, orderBy: { sequence: 'desc' },
    select: { sequence: true },
  })
  if ((lastCorrection?.sequence.toString() ?? '0') !== command.expectedCorrectionSequence) return refuse('stale_correction')
  if (!same(input.context, financeNativeRuleContext(context))) return refuse('evidence_mismatch')
  const original = await context.tx.financeNativeDocument.findFirst({
    where: { ledgerId: context.ledgerId, id: input.originalDocument.id, kind: 'invoice', legalFinalization: { isNot: null } },
    include: { legalEvidence: true },
  })
  if (!original?.legalEvidence) return refuse('scope_not_found')
  if (original.issuerId !== command.issuer.issuerId) return refuse('issuer_mismatch')
  const retained = verifyFinanceNativeDocumentEvidence({ documentId: original.id, operationId: original.operationId,
    rules: original.legalEvidence.rules, evidenceHash: original.legalEvidence.evidenceHash,
    minimumRetainThrough: original.legalEvidence.minimumRetainThrough.toISOString().slice(0, 10),
    legalHold: original.legalEvidence.legalHold, preparation: original.legalEvidence.preparation })
  if (retained.rules.kind !== 'invoice' || !same(input.original, retained.rules.input)
    || input.originalDocument.revision !== 1 || input.originalDocument.number !== original.number
    || input.originalDocument.issueDate !== original.issueDate.toISOString().slice(0, 10)
    || !same(input.priorCredits, await readFinanceNativeCorrectionState(context, original.id))) return refuse('evidence_mismatch')
  const result = evaluateFinanceNativeCorrectionRules(input)
  if (result.status !== 'accepted') return refuseFinanceNativeRules(financeNativeCreditRefusal(input, result.failures))
  // The country review found that the initial pure module falsely completed CZ recognition without efforts.
  // Preserve refusal until its owner supplies actual evidence semantics; never infer effort from eventDate/download.
  if (result.recognition === 'requires_recipient_availability_efforts' && !result.taxRecognitionPeriodPending)
    return refuse('evidence_mismatch')
  return seal({ documentId, operationId: context.operationId, rules: { kind: 'credit', input, result },
    minimumRetainThrough: [retained.minimumRetainThrough, result.minimumRetainThrough].sort().at(-1)!,
    legalHold: retained.legalHold || result.legalHold, preparation })
}

/** Insert before the closing native event, with exactly the hash used on the immutable document row. */
export const persistFinanceNativeDocumentEvidence = async (context: FinanceNativeTransaction,
  raw: FinanceNativeDocumentEvidence): Promise<void> => {
  const evidence = verifyFinanceNativeDocumentEvidence(raw)
  if (evidence.operationId !== context.operationId
    || !same(evidence.rules.input.context, financeNativeRuleContext(context))) return refuse('evidence_mismatch')
  await context.tx.financeNativeDocumentEvidence.create({ data: { ledgerId: context.ledgerId,
    documentId: evidence.documentId, operationId: context.operationId,
    rules: evidence.rules as Prisma.InputJsonValue, evidenceHash: evidence.evidenceHash,
    minimumRetainThrough: new Date(evidence.minimumRetainThrough + 'T00:00:00.000Z'), legalHold: evidence.legalHold,
    preparation: evidence.preparation as Prisma.InputJsonValue } })
}
