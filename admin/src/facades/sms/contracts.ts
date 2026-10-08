import { z } from 'zod'

const DocumentSchema = z.object({
  id: z.string(), kind: z.string(), name: z.string(), status: z.enum(['ready', 'expired', 'rejected']),
  uploadedAt: z.string(), reason: z.string().nullable(),
})
export const BusinessSchema = z.object({
  id: z.string(), revision: z.number(), name: z.string(), country: z.string(), registration: z.string(),
  address: z.string(), city: z.string(), postalCode: z.string(), website: z.string(),
  representative: z.string(), email: z.string(), documents: z.array(DocumentSchema), archived: z.boolean(),
})
export type SmsBusiness = z.infer<typeof BusinessSchema>
export const RequirementSchema = z.object({
  key: z.string(), label: z.string(), required: z.boolean(), type: z.enum(['text', 'email', 'document', 'select']),
  hint: z.string(), alternatives: z.array(z.string()),
  options: z.array(z.object({ value: z.string(), label: z.string() })).default([]),
  when: z.object({ key: z.string(), equals: z.string() }).optional(),
})
export const EligibilitySchema = z.object({
  country: z.string(), name: z.string(), state: z.enum([
    'ready', 'application', 'missing', 'pending', 'action', 'unknown', 'unavailable',
  ]), reason: z.string(), source: z.string(), checkedAt: z.string(),
  applicationId: z.string().nullable(), requirements: z.array(RequirementSchema),
})
export type SmsEligibility = z.infer<typeof EligibilitySchema>
export const VerificationSchema = z.object({
  state: z.enum(['not-required', 'required', 'waiting', 'submitted', 'verified', 'expired', 'failed', 'unavailable']),
  mode: z.enum(['hosted', 'embedded', 'manual']), url: z.string().nullable(), qrImage: z.string().nullable(),
  expiresAt: z.string().nullable(), provider: z.string(), detail: z.string(),
})
export const ApplicationSchema = z.object({
  id: z.string(), revision: z.number(), businessId: z.string(), country: z.string(),
  status: z.enum(['draft', 'pending', 'reviewing', 'rejected', 'provisional', 'approved', 'expired']),
  fields: z.record(z.string(), z.string()), documentIds: z.array(z.string()), requirements: z.array(RequirementSchema),
  issues: z.array(z.object({ key: z.string(), message: z.string() })),
  submittedAt: z.string().nullable(), updatedAt: z.string(), validUntil: z.string().nullable(),
  numberId: z.string().nullable(), verification: VerificationSchema,
  history: z.array(z.object({ at: z.string(), status: z.string(), detail: z.string() })),
})
export type SmsApplication = z.infer<typeof ApplicationSchema>
export const NumberSchema = z.object({
  id: z.string(), revision: z.number(), number: z.string(), name: z.string(), description: z.string(),
  country: z.string(), businessId: z.string(), businessName: z.string(), applicationId: z.string(),
  teamId: z.string().nullable(), teamName: z.string().nullable(), agentId: z.string().nullable(),
  agentName: z.string().nullable(), automaticReplies: z.boolean(),
  status: z.enum(['active', 'setup', 'paused', 'suspended', 'released']),
  rental: z.number(), currency: z.string(), routingReady: z.boolean(), registrationReady: z.boolean(),
  serviceName: z.string(), serviceNumbers: z.array(z.string()), smartEncoding: z.boolean(),
  validityPeriod: z.number(), monthlyBudget: z.number(),
  destinations: z.array(z.object({
    country: z.string(), name: z.string(), enabled: z.boolean(),
    providerState: z.enum(['ready', 'blocked', 'registration', 'unknown']),
    twoWay: z.enum(['supported', 'carrier', 'rewritten']),
  })), canManage: z.boolean(),
})
export type SmsNumber = z.infer<typeof NumberSchema>
export const InventorySchema = z.object({
  numbers: z.array(z.object({ number: z.string(), country: z.string(), mobile: z.boolean(), sms: z.boolean() })),
  monthlyPrice: z.number(), segmentPrice: z.number(), currency: z.string(), quoteId: z.string(),
})
export const DirectorySchema = z.object({
  businesses: z.array(BusinessSchema), numbers: z.array(NumberSchema), applications: z.array(ApplicationSchema),
  teams: z.array(z.object({ id: z.string(), name: z.string() })),
})
