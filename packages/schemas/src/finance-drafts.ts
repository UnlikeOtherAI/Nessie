import { z } from 'zod'
import { FinanceClientRefSchema, type FinanceClientRef } from './finance-clients.js'
import { FinanceCurrencySchema, FinanceLineInputSchema, FinanceAcceptedLineSchema,
  FINANCE_MONEY_POLICY_VERSION, FinanceCurrencyCatalogueVersionSchema,
  financeCurrencyCatalogueFor, type FinanceCurrency,
  type FinanceLineInput } from './finance-money.js'

export const FINANCE_DRAFT_CONTRACT_VERSION = 1 as const
const Id = z.string().uuid()
const Text = z.string().min(1).max(500)
const Version = z.number().int().positive().safe()
const Time = z.string().datetime()
export type FinanceDraftSource = { kind: 'entered' } | { kind: 'file'; attachmentId: string; locator: string }
  | { kind: 'crm'; reference: FinanceClientRef; fieldKey: string; authorityVersion: string; schemaVersion: string;
    recordVersion: string | null; observedAt: string }
export const FinanceDraftSourceSchema: z.ZodType<FinanceDraftSource> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entered') }).strict(),
  z.object({ kind: z.literal('crm'), reference: FinanceClientRefSchema, fieldKey: Text,
    authorityVersion: Text, schemaVersion: Text, recordVersion: Text.nullable(), observedAt: Time }).strict(),
  // An accepted document transcription, not an extraction or a claim that the file proves an obligation.
  z.object({ kind: z.literal('file'), attachmentId: Id, locator: z.string().min(1).max(200) }).strict(),
])
type DraftField<T> = { value: T; source: FinanceDraftSource }
type DraftAddress = { lines: DraftField<string>[]; locality?: DraftField<string>; region?: DraftField<string>;
  postalCode?: DraftField<string>; countryCode: DraftField<string> }
type DraftCommercial = { legalName?: DraftField<string>; address?: DraftAddress;
  registration?: DraftField<string>; taxIdentifier?: DraftField<string> }
type DraftParty = { role: 'business' | 'person'; reference: FinanceClientRef; commercial: DraftCommercial }
// A document embeds these values many times. Keep the public declaration in terms of the domain types.
export type FinanceDraftContent = {
  schemaVersion: 1; billTo: DraftParty; serviceLocation: { address: DraftAddress } | null
  deliveryContact: { role: 'person'; reference: FinanceClientRef; name?: DraftField<string>;
    email?: DraftField<string>; phone?: DraftField<string> } | null
  payer: DraftParty | null; issuerIntent: DraftCommercial; currency: DraftField<FinanceCurrency> | null
  issueDate: DraftField<string> | null; dueDate: DraftField<string> | null; terms: DraftField<string> | null
  lines: { lineId: string; description: DraftField<string>; quantity: DraftField<string>;
    unitPrice: DraftField<string>; discountPercent: DraftField<string>; tax: DraftField<FinanceLineInput['tax']> }[]
  evidence: { attachmentId: string; purpose: 'supporting' | 'source_document' }[]
}
const field = <T extends z.ZodTypeAny>(value: T) => z.object({ value, source: FinanceDraftSourceSchema }).strict()
export const FinanceDraftTextFieldSchema = field(Text)
const Address = z.object({ lines: z.array(FinanceDraftTextFieldSchema).min(1).max(4),
  locality: FinanceDraftTextFieldSchema.optional(), region: FinanceDraftTextFieldSchema.optional(),
  postalCode: FinanceDraftTextFieldSchema.optional(), countryCode: field(z.string().regex(/^[A-Z]{2}$/)) }).strict()
const Commercial = z.object({ legalName: FinanceDraftTextFieldSchema.optional(), address: Address.optional(),
  registration: FinanceDraftTextFieldSchema.optional(),
  taxIdentifier: FinanceDraftTextFieldSchema.optional() }).strict()
export const FinanceDraftPartySchema: z.ZodType<DraftParty> = z.object({ role: z.enum(['business', 'person']),
  reference: FinanceClientRefSchema, commercial: Commercial }).strict()
const DeliveryContact = z.object({ role: z.literal('person'), reference: FinanceClientRefSchema,
  name: FinanceDraftTextFieldSchema.optional(),
  email: field(z.string().email().max(320)).optional(), phone: FinanceDraftTextFieldSchema.optional() }).strict()
const Line = z.object({ lineId: FinanceLineInputSchema.shape.lineId,
  description: FinanceDraftTextFieldSchema, quantity: field(FinanceLineInputSchema.shape.quantity),
  unitPrice: field(FinanceLineInputSchema.shape.unitPrice),
  discountPercent: field(FinanceLineInputSchema.shape.discountPercent),
  tax: field(FinanceLineInputSchema.shape.tax) }).strict()
const DateField = field(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00.000Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}, 'Invalid calendar date'))
export const FinanceDraftContentSchema: z.ZodType<FinanceDraftContent> = z.object({
  schemaVersion: z.literal(1), billTo: FinanceDraftPartySchema,
  // Explicit document address only: current CRM location selection has no proven resolver yet.
  serviceLocation: z.object({ address: Address }).strict().nullable(),
  deliveryContact: DeliveryContact.nullable(), payer: FinanceDraftPartySchema.nullable(),
  issuerIntent: Commercial, currency: field(FinanceCurrencySchema).nullable(),
  issueDate: DateField.nullable(), dueDate: DateField.nullable(),
  terms: field(z.string().min(1).max(2000)).nullable(), lines: z.array(Line).max(1000),
  evidence: z.array(z.object({ attachmentId: Id, purpose: z.enum(['supporting', 'source_document']) }).strict()).max(20),
}).strict().superRefine((value, ctx) => {
  for (const [name, ids] of [['line', value.lines.map(line => line.lineId)],
    ['file', value.evidence.map(file => file.attachmentId)]] as const)
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom,
      message: 'Duplicate ' + name + ' identity' })
  const parties = [value.billTo, value.deliveryContact, value.payer].filter(party => party !== null)
  for (const party of parties) if (party.reference.organizationId !== value.billTo.reference.organizationId
    || party.reference.teamId !== value.billTo.reference.teamId)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Party scope mismatch' })
})
export const FinanceDraftWriteSchema = z.object({ contractVersion: z.literal(1), key: Id,
  draftId: Id, expectedRevision: z.number().int().nonnegative().safe(), content: FinanceDraftContentSchema }).strict()
export type FinanceDraftWrite = z.infer<typeof FinanceDraftWriteSchema>
export const FinanceDraftDeleteSchema = z.object({ contractVersion: z.literal(1), key: Id,
  draftId: Id, expectedRevision: Version }).strict()
export type FinanceDraftDelete = z.infer<typeof FinanceDraftDeleteSchema>
export const FinanceDraftReceiptSchema = z.object({ operationId: Id, key: Id, contractVersion: z.literal(1),
  inputHash: z.string().regex(/^[a-f0-9]{64}$/), draftId: Id, revision: Version,
  action: z.enum(['create', 'save', 'delete']), outcome: z.literal('committed'), committedAt: Time,
  actor: z.object({ type: z.literal('user'), id: Id, subject: z.string().nullable() }).strict(),
  eventSequence: z.string().regex(/^[1-9][0-9]*$/) }).strict()
export type FinanceDraftReceipt = z.infer<typeof FinanceDraftReceiptSchema>
export const FinanceDraftValidationSchema = z.object({ issueReadiness: z.literal('unavailable'),
  reasons: z.array(z.enum(['jurisdiction_rules_unavailable', 'issuer_incomplete', 'bill_to_incomplete',
    'currency_missing', 'lines_missing'])).min(1), obligation: z.literal(false) }).strict()
export const FinanceDraftPreviewSchema = z.object({ policyVersion: z.literal(FINANCE_MONEY_POLICY_VERSION),
  currencyCatalogueVersion: FinanceCurrencyCatalogueVersionSchema, currency: FinanceCurrencySchema,
  precision: z.number().int().min(0).max(3), lines: z.array(FinanceAcceptedLineSchema).max(1000),
  netAmount: z.string(), taxAmount: z.string(), grossAmount: z.string() }).strict()
  .refine(value => value.currencyCatalogueVersion === financeCurrencyCatalogueFor(value.currency),
    'Currency catalogue does not match preview currency')
export const FinanceDraftReferenceObservationSchema = z.object({ reference: FinanceClientRefSchema,
  role: z.enum(['business', 'person']), authorityVersion: Text, schemaVersion: Text,
  recordVersion: Text.nullable(), observedAt: Time }).strict()
export type FinanceDraftReferenceObservation = z.infer<typeof FinanceDraftReferenceObservationSchema>
export const FinanceDraftRecordSchema = z.object({ id: Id, organizationId: Id, teamId: Id, revision: Version,
  createdAt: Time, savedAt: Time, deletedAt: Time.nullable(), content: FinanceDraftContentSchema,
  preview: FinanceDraftPreviewSchema.nullable(), validation: FinanceDraftValidationSchema,
  referenceObservations: z.array(FinanceDraftReferenceObservationSchema).min(1).max(3),
  lastSavedReceipt: FinanceDraftReceiptSchema }).strict()
export type FinanceDraftRecord = z.infer<typeof FinanceDraftRecordSchema>
export const FinanceDraftInventoryQuerySchema = z.object({ afterId: Id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  authorityBindingId: Id.optional(), nativeObjectId: z.string().min(1).max(200).optional(),
  nativeRecordId: z.string().min(1).max(200).optional() }).strict().superRefine((value, ctx) => {
  const present = [value.authorityBindingId, value.nativeObjectId, value.nativeRecordId].filter(Boolean).length
  if (present !== 0 && present !== 3) ctx.addIssue({ code: z.ZodIssueCode.custom,
    message: 'An explicit client filter requires its complete identity' })
})
export type FinanceDraftInventoryQuery = z.infer<typeof FinanceDraftInventoryQuerySchema>
export const FinanceDraftInventorySchema = z.object({ drafts: z.array(FinanceDraftRecordSchema.omit({ content: true })
  .extend({ billTo: FinanceDraftPartySchema })).max(100), nextAfterId: Id.nullable(),
  coverage: z.enum(['page', 'exhausted']), financialMeaning: z.literal('draft_intent_only') }).strict()
export type FinanceDraftInventory = z.infer<typeof FinanceDraftInventorySchema>

export const FinanceDraftMutationResultSchema = z.object({ receipt: FinanceDraftReceiptSchema,
  replayed: z.boolean() }).strict()
export type FinanceDraftMutationResult = z.infer<typeof FinanceDraftMutationResultSchema>
export const FinanceDraftReceiptReadbackSchema = z.object({ receipt: FinanceDraftReceiptSchema.nullable() }).strict()

/** Current selected-team action visibility; every mutation still reauthorizes independently. */
export const FinanceDraftCapabilitiesSchema = z.object({ contractVersion: z.literal(1),
  organizationId: Id, teamId: Id, actions: z.object({ create: z.boolean(), edit: z.boolean(),
    revoke: z.boolean() }).strict() }).strict()
export type FinanceDraftCapabilities = z.infer<typeof FinanceDraftCapabilitiesSchema>
