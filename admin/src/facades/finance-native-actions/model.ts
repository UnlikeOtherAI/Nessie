import { z } from 'zod'
import { FinanceNativeIdSchema, type FinanceNativeReceipt } from '@nessie/schemas'
import { getFinanceInvoicingJurisdiction } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import { nativeActionFieldNames } from './fields'
import { NativeActionAttemptSchema, type NativeActionCommand, type NativeActionContext,
  type NativeActionKind, type NativeActionReview } from './contracts'

export const NativeActionBufferSchema = z.object({ version: z.literal(1), kind: z.enum(['invoice', 'credit']),
  targetId: FinanceNativeIdSchema, ledgerId: FinanceNativeIdSchema,
  fields: z.record(z.string().max(4000)).refine(fields => Object.keys(fields).every(key =>
    nativeActionFieldNames.includes(key) || key === 'seriesId')),
  lines: z.array(z.object({ lineId: z.string().min(1).max(100), selected: z.boolean(),
    netAmount: z.string().max(100), quantity: z.string().max(100) }).strict()).max(1000),
  attempt: NativeActionAttemptSchema.nullable(),
  history: z.array(NativeActionAttemptSchema).max(100),
}).strict()
export type NativeActionBuffer = z.infer<typeof NativeActionBufferSchema>
export const emptyNativeActionBuffer = (kind: NativeActionKind, ledgerId: string,
  targetId: string): NativeActionBuffer => ({ version: 1, kind, ledgerId, targetId,
  fields: {}, lines: [], attempt: null, history: [] })
export const reviveNativeActionBuffer = (value: unknown, kind: NativeActionKind,
  ledgerId: string, targetId: string): NativeActionBuffer | null => {
  const parsed = NativeActionBufferSchema.safeParse(value)
  if (!parsed.success) return null
  const buffer = parsed.data
  if (buffer.kind !== kind || buffer.ledgerId !== ledgerId || buffer.targetId !== targetId) return null
  for (const attempt of [...buffer.history, ...(buffer.attempt ? [buffer.attempt] : [])]) {
    const reviewed = attempt.reviewed
    if (reviewed.kind !== kind || reviewed.command.ledgerId !== ledgerId
      || (reviewed.kind === 'invoice' ? reviewed.command.draftId : reviewed.command.originalInvoiceId) !== targetId)
      return null
    if (attempt.receipt && !receiptMatches(reviewed, attempt.receipt)) return null
  }
  return buffer
}
/** Raw date/money strings are retained; schema validation never rounds, parses floats or drops a line. */
export const buildNativeActionCommand = (context: NativeActionContext, buffer: NativeActionBuffer,
  key: string): NativeActionCommand => {
  const fields = buffer.fields
  const bool = (name: string) => fields[name] === 'yes' ? true : fields[name] === 'no' ? false : undefined
  const nullable = (name: string) => fields[name] || null
  const series = context.series.find(row => row.id === fields.seriesId && row.kind === context.kind
    && row.ledgerId === context.ledgerId && row.issuerId === context.issuer.configuration.reference.issuerId)
  if (!series || context.kind !== buffer.kind || context.ledgerId !== buffer.ledgerId)
    throw new Error('FINANCE_NATIVE_ACTION_INPUT')
  const common = { contractVersion: 1, key, ledgerId: context.ledgerId,
    issuer: context.issuer.configuration.reference, seriesId: series.id }
  if (context.kind === 'invoice') {
    if (context.draft.id !== buffer.targetId || context.draft.deletedAt) throw new Error('FINANCE_NATIVE_ACTION_INPUT')
    const status = fields.recipientTaxIdentifierStatus
    const recipientTaxIdentifier = status === 'allocated' ? { status, value: fields.recipientTaxIdentifierValue }
      : status ? { status } : undefined
    const hasFx = Boolean(
      fields.fxSourceCurrency || fields.fxTargetCurrency || fields.fxRate
      || fields.fxRateDate || fields.fxRateSource,
    )
    const countrySpec = context.issuer.configuration.issuingCountryCode
      ? getFinanceInvoicingJurisdiction(context.issuer.configuration.issuingCountryCode)
      : null
    // For UK issuers, emit the issuer's explicitly adopted UK VAT FX method (never silently relabeling
    // an undeclared or HMRC-period-rate issuer as market_selling, which HMRC prohibits without agreement).
    const fxMethod = countrySpec?.countryCode === 'GB'
      ? (context.issuer.commercialProfile?.ukVatFxMethod ?? 'other')
      : (countrySpec?.vat.fxMethod ?? 'ecb')
    const localTaxFx = hasFx ? {
      method: fxMethod,
      sourceCurrency: fields.fxSourceCurrency,
      targetCurrency: fields.fxTargetCurrency,
      sourceUnits: '1',
      targetUnits: fields.fxRate,
      effectiveDate: fields.fxRateDate,
      sourceReference: fields.fxRateSource?.trim() || countrySpec?.vat.fxSourceLabel || 'Central bank rate',
    } : null
    const statutoryDisclosures = context.issuer.appearance?.statutoryDisclosures
      ?? context.issuer.commercialProfile?.statutoryDisclosures
    return { kind: 'invoice', command: FinanceNativeInvoiceCommitSchema.parse({ ...common,
      draftId: context.draft.id, expectedDraftRevision: context.draft.revision, expectedDraftHash: context.draftHash,
      facts: { ...context.issuer.commercialProfile,
        ...(statutoryDisclosures ? { statutoryDisclosures } : {}),
        debtorEstablishedCountryCode: fields.debtorEstablishedCountryCode,
        placeOfSupplyCountryCode: fields.placeOfSupplyCountryCode, recipientKind: fields.recipientKind,
        supplyKind: fields.supplyKind, supplyStatus: fields.supplyStatus,
        discountTreatment: fields.discountTreatment, earlierPaymentOrInvoice: bool('earlierPaymentOrInvoice'),
        supplyDate: fields.supplyDate, taxPointDate: nullable('taxPointDate'), taxTreatment: fields.taxTreatment,
        recipientTaxIdentifier, dueDateBasis: fields.dueDateBasis,
        electronicRecipientAgreement: bool('electronicRecipientAgreement'),
        plannedAvailabilityDate: fields.plannedAvailabilityDate, accountingPeriodEnd: fields.accountingPeriodEnd,
        vatPeriodEnd: nullable('vatPeriodEnd'), retentionExtensionThrough: nullable('retentionExtensionThrough'),
        legalHold: bool('legalHold'), localTaxFx,
      },
    }) }
  }
  if (context.original.id !== buffer.targetId || context.original.kind !== 'invoice')
    throw new Error('FINANCE_NATIVE_ACTION_INPUT')
  return { kind: 'credit', command: FinanceNativeCreditCommitSchema.parse({ ...common,
    originalInvoiceId: context.original.id, expectedCorrectionSequence: context.correctionSequence,
    issueDate: fields.issueDate, reason: fields.reason,
    correction: { correctionCase: fields.correctionCase, eventDate: fields.eventDate,
      ...(fields.awarenessDate ? { awarenessDate: fields.awarenessDate } : {}),
      vatStatusUnchanged: bool('vatStatusUnchanged'), refundOrOffsetDate: nullable('refundOrOffsetDate'),
      accountingPeriodEnd: fields.accountingPeriodEnd, vatPeriodEnd: nullable('vatPeriodEnd'),
      retentionExtensionThrough: nullable('retentionExtensionThrough'), legalHold: bool('legalHold') },
    lines: buffer.lines.filter(line => line.selected).map(({ lineId, netAmount, quantity }) => {
      if (!context.original.content.lines.some(line => line.lineId === lineId))
        throw new Error('FINANCE_NATIVE_ACTION_INPUT')
      return { lineId, netAmount, quantity }
    }),
  }) }
}
export const actionName = (kind: NativeActionKind) => kind === 'invoice' ? 'invoice.issue' as const : 'credit.issue' as const
export const preparationAction = (kind: NativeActionKind) =>
  kind === 'invoice' ? 'invoice.prepare' as const : 'credit.prepare' as const
export const receiptAction = (review: NativeActionReview) =>
  review.preparationHash ? preparationAction(review.kind) : actionName(review.kind)
export const sameReviewedCommand = (input: NativeActionCommand, review: NativeActionReview): boolean =>
  input.kind === review.kind
  && JSON.stringify(input.command) === JSON.stringify(review.command)
export const receiptMatches = (review: NativeActionReview, receipt: FinanceNativeReceipt): boolean =>
  receipt.action === receiptAction(review) && receipt.key === review.command.key
  && receipt.ledgerId === review.command.ledgerId && receipt.inputHash === (review.preparationHash ?? review.inputHash)
export const nativeContextMatches = (context: NativeActionContext, kind: NativeActionKind,
  ledgerId: string, targetId: string, organizationId: string, teamId: string): boolean => {
  const issuer = context.issuer.configuration.reference
  if (context.kind !== kind || context.ledgerId !== ledgerId
    || issuer.organizationId !== organizationId || issuer.teamId !== teamId) return false
  if (context.kind === 'invoice') return context.draft.id === targetId && context.draft.organizationId === organizationId
    && context.draft.teamId === teamId && !context.draft.deletedAt
  return context.original.id === targetId && context.original.kind === 'invoice'
    && context.original.authority.issuer.organizationId === organizationId
    && context.original.authority.issuer.teamId === teamId
    && context.original.authority.ledger.kind === 'native' && context.original.authority.ledger.ledgerId === ledgerId
    && context.original.economicDebtor.organizationId === organizationId
    && context.original.economicDebtor.teamId === teamId
}
