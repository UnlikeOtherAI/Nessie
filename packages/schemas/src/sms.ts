import { z } from 'zod'

const Country = z.string().regex(/^[A-Z]{2}$/)
const Id = z.string().uuid()
const Timestamp = z.string().datetime()

export const PhoneNumberType = z.enum(['mobile', 'local', 'national', 'toll-free'])
export type PhoneNumberType = z.infer<typeof PhoneNumberType>
const SmsBusinessAddressPolicy = z.enum(['worldwide', 'domestic', 'locality', 'unknown'])

/** Stock with different address restrictions stays separate even within one rental class. */
export const SmsCountryChoicesSchema = z.object({
  country: Country, incomplete: z.boolean(), types: z.array(z.object({
    numberType: PhoneNumberType, sms: z.boolean(), voice: z.boolean(), addressPolicy: SmsBusinessAddressPolicy,
  })),
})
export type SmsCountryChoices = z.infer<typeof SmsCountryChoicesSchema>

/** Only UOA-authorized customer amounts belong in this public contract. */
export const SmsFinalQuoteSchema = z.object({
  id: z.string().min(1), amount: z.string().regex(/^\d+(?:\.\d+)?$/), currency: z.string().regex(/^[A-Z]{3}$/),
  expiresAt: Timestamp, organizationId: Id, country: Country, numberType: PhoneNumberType,
  direction: z.enum(['monthly', 'inbound', 'outbound']),
  carrier: z.string().nullable(), mcc: z.string().nullable(), mnc: z.string().nullable(),
  rateBasis: z.enum(['monthly_mobile', 'monthly_number', 'inbound_mobile', 'inbound_number',
    'maximum_mobile_carrier', 'maximum_number_carrier']).optional(),
}).strict()
export type SmsFinalQuote = z.infer<typeof SmsFinalQuoteSchema>

export const SmsDocumentFieldSchema = z.object({
  key: z.string(), label: z.string(), hint: z.string(), required: z.boolean(),
  type: z.enum(['text', 'address']),
})
export const SmsDocumentTypeSchema = z.object({
  value: z.string(), label: z.string(), fields: z.array(SmsDocumentFieldSchema),
  fileRequirement: z.enum(['required', 'optional', 'unknown']).default('unknown'),
})
export const SmsRequirementSchema = z.object({
  key: z.string(), label: z.string(), required: z.boolean(), type: z.enum(['text', 'email', 'document', 'select']),
  hint: z.string(), alternatives: z.array(z.string()),
  options: z.array(z.object({ value: z.string(), label: z.string() })),
  documentTypes: z.array(SmsDocumentTypeSchema),
  when: z.object({ key: z.string(), equals: z.string() }).optional(),
  /** Answered by Nessie from the applying organisation and business; never shown or asked. */
  internal: z.boolean().default(false), value: z.string().nullable().default(null),
})
export const SmsDocumentSchema = z.object({
  id: Id, kind: z.string(), name: z.string(), status: z.enum(['ready', 'expired', 'rejected']),
  uploadedAt: Timestamp, reason: z.string().nullable(), attributes: z.record(z.unknown()),
  hasFile: z.boolean().default(false),
})
export const SmsAddressSchema = z.object({
  id: Id, customerName: z.string(), street: z.string(), city: z.string(), region: z.string(),
  postalCode: z.string(), country: Country, state: z.enum(['dispatching', 'ready', 'failed', 'uncertain']),
  operationId: Id.nullable().optional(),
})
export const SmsBusinessSchema = z.object({
  id: Id, revision: z.number().int(), name: z.string(), country: z.string(), registration: z.string(),
  address: z.string(), city: z.string(), postalCode: z.string(), website: z.string(),
  representative: z.string(), email: z.string(), documents: z.array(SmsDocumentSchema),
  addresses: z.array(SmsAddressSchema), archived: z.boolean(),
})
export const SmsEligibilitySchema = z.object({
  numberType: PhoneNumberType.optional(),
  addressPolicy: SmsBusinessAddressPolicy.default('unknown'),
  country: Country, name: z.string(), state: z.enum([
    'ready', 'application', 'missing', 'pending', 'action', 'unknown', 'unavailable',
  ]), reason: z.string(), source: z.string(), checkedAt: Timestamp,
  applicationId: Id.nullable(), requirements: z.array(SmsRequirementSchema),
})
export const SmsVerificationSchema = z.object({
  state: z.enum(['not-required', 'required', 'waiting', 'submitted', 'verified', 'expired', 'failed', 'unavailable']),
  mode: z.enum(['hosted', 'embedded', 'manual']), url: z.string().nullable(), qrImage: z.string().nullable(),
  expiresAt: Timestamp.nullable(), provider: z.string(), detail: z.string(),
})
export const SmsApplicationSchema = z.object({
  id: Id, revision: z.number().int(), businessId: Id, country: Country, numberType: PhoneNumberType.default('mobile'),
  status: z.enum(['draft', 'pending', 'reviewing', 'rejected', 'provisional', 'approved', 'expired', 'cancelled']),
  fields: z.record(z.string()), documentIds: z.array(Id), requirements: z.array(SmsRequirementSchema),
  contactEmail: z.string().email().nullable().default(null),
  operation: z.object({ id: Id, kind: z.string(), state: z.string() }).nullable().default(null),
  issues: z.array(z.object({ key: z.string(), message: z.string() })),
  submittedAt: Timestamp.nullable(), updatedAt: Timestamp, validUntil: Timestamp.nullable(),
  numberId: Id.nullable(), verification: SmsVerificationSchema,
  history: z.array(z.object({ at: Timestamp, status: z.string(), detail: z.string() })),
})
export const SmsNumberSchema = z.object({
  id: Id, revision: z.number().int(), number: z.string(), name: z.string(), description: z.string(),
  country: Country, businessId: Id, businessName: z.string(), applicationId: Id,
  teamId: Id.nullable(), teamName: z.string().nullable(), agentId: z.string().nullable(),
  agentName: z.string().nullable(), automaticReplies: z.boolean(),
  smsCapable: z.boolean().default(true),
  voiceCapable: z.boolean().nullable().default(null), voiceAllowed: z.boolean().default(false),
  personalOwnerSubject: z.string().nullable().default(null),
  personalOwnerName: z.string().nullable().default(null),
  voiceAgentId: Id.nullable().default(null),
  voiceAgentName: z.string().nullable().default(null), voiceInboundEnabled: z.boolean().default(false),
  voiceOutboundEnabled: z.boolean().default(false),
  voiceRevision: z.number().int().nonnegative().nullable().default(null),
  status: z.enum(['active', 'setup', 'paused', 'suspended', 'released', 'unacquired']),
  monthlyQuote: SmsFinalQuoteSchema.nullable(), routingReady: z.boolean(), registrationReady: z.boolean(),
  serviceName: z.string(), serviceNumbers: z.array(z.string()), smartEncoding: z.boolean(),
    validityPeriod: z.number().int(),
  destinations: z.array(z.object({
    country: Country, name: z.string(), enabled: z.boolean(),
    providerState: z.enum(['ready', 'blocked', 'registration', 'unknown']),
    twoWay: z.enum(['supported', 'carrier', 'rewritten']),
  })), canManage: z.boolean(),
  operation: z.object({ id: Id, kind: z.string(), state: z.string() }).nullable(),
})
export const SmsInventorySchema = z.object({
  numbers: z.array(z.object({
    number: z.string(), country: Country, numberType: PhoneNumberType.default('mobile'),
    mobile: z.boolean(), sms: z.boolean(),
    /** Twilio's voice capability is independent of SMS; null means the inventory did not say. */
    voice: z.boolean().nullable(),
    addressRequirements: z.enum(['none', 'any', 'local', 'foreign']),
  })), monthlyQuote: SmsFinalQuoteSchema.nullable(), messageQuotes: z.array(SmsFinalQuoteSchema),
  quotation: z.enum(['available', 'unavailable']),
  /** The billing authority's reason for withholding a quote, when known. */
  quotationIssue: z.enum(['BILLING_REGION_REQUIRED', 'NUMBER_TYPE_PRICE_REQUIRED']).nullable().optional(),
})
export const SmsDirectorySchema = z.object({
  businesses: z.array(SmsBusinessSchema), numbers: z.array(SmsNumberSchema), applications: z.array(
    SmsApplicationSchema),
  teams: z.array(z.object({ id: Id, name: z.string() })),
})
/**
 * The five server settings that together turn the SMS provider on, by name only. The runtime reads exactly
 * these, and the unconfigured Phone numbers state names them, so the two can never disagree.
 */
export const SMS_PROVIDER_SETTINGS = {
  accountSid: 'TWILIO_ACCOUNT_SID', apiKeySid: 'TWILIO_API_KEY_SID', apiKeySecret: 'TWILIO_API_KEY_SECRET',
  webhookAuthToken: 'TWILIO_AUTH_TOKEN', publicOrigin: 'NESSIE_SMS_PUBLIC_ORIGIN',
} as const
export const SmsStatusSchema = z.object({
  configured: z.boolean(), quotation: z.enum(['available', 'unavailable']),
  hostedIdentity: z.literal('unavailable'), geoPermissionManagement: z.literal('console'),
})
/** What an official business register says about a registration number; null when it said nothing usable. */
export const SmsRegisterLookupSchema = z.object({ match: z.object({
  legalName: z.string(), registrationNumber: z.string(),
  /** The register's legal form, coarsened to what number applications ask; null when it names another form. */
  legalForm: z.enum(['company', 'partnership', 'sole_trader']).nullable(),
  address: z.object({ street: z.string(), city: z.string(), region: z.string(), postalCode: z.string(),
    country: z.string() }),
}).nullable() })
export type SmsRegisterMatch = NonNullable<z.infer<typeof SmsRegisterLookupSchema>['match']>
export const SmsActionResultSchema = z.object({ id: Id.optional(), operationId: Id.optional(),
  state: z.string().optional(), checkoutUrl: z.string().url().nullable().optional(),
  phoneNumber: z.string().optional(), paymentQuote: SmsFinalQuoteSchema.optional(),
  paymentState: z.enum(['payment_required', 'payment_pending', 'paid', 'active', 'ending', 'ended',
    'recovery_required', 'refund_required']).optional() })
export type SmsBusiness = z.infer<typeof SmsBusinessSchema>
export type SmsApplication = z.infer<typeof SmsApplicationSchema>
export type SmsNumber = z.infer<typeof SmsNumberSchema>
export type SmsEligibility = z.infer<typeof SmsEligibilitySchema>
export type SmsInventory = z.infer<typeof SmsInventorySchema>

/** A person texts a customer first, from one of the selected team's SMS channels. */
export const SmsConversationStartInputSchema = z.object({
  endpointId: Id, to: z.string().trim().min(1).max(32), body: z.string().trim().min(1).max(1600),
  idempotencyKey: Id,
}).strict()
/** The conversation the text opened, or the one the number already has on the channel (`existing`, nothing sent). */
export const SmsConversationStartResultSchema = z.object({
  conversationId: Id, existing: z.boolean(), messageId: Id.nullable(), deliveryState: z.string().nullable(),
})
