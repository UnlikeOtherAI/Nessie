import { z } from 'zod'

export const CURRENT_FINANCE_TERMS_VERSION = '2026-12-20.v1' as const

export const FinanceTermsSurfaceSchema = z.enum(['web_admin', 'cfo_agent', 'api'])
export type FinanceTermsSurface = z.infer<typeof FinanceTermsSurfaceSchema>

export const FinanceTermsAcknowledgementsInputSchema = z.object({
  notFinancialService: z.literal(true),
  userResponsibleForVerificationAndFiling: z.literal(true),
  aiMakesMistakesHumanReviewRequired: z.literal(true),
  liabilityLimitsAndAuditLogConsent: z.literal(true),
}).strict()
export type FinanceTermsAcknowledgementsInput = z.infer<typeof FinanceTermsAcknowledgementsInputSchema>

export const FinanceTermsAcknowledgementsRecordSchema = z.object({
  notFinancialService: z.boolean(),
  userResponsibleForVerificationAndFiling: z.boolean(),
  aiMakesMistakesHumanReviewRequired: z.boolean(),
  liabilityLimitsAndAuditLogConsent: z.boolean(),
}).strict()
export type FinanceTermsAcknowledgementsRecord = z.infer<typeof FinanceTermsAcknowledgementsRecordSchema>

export const FinanceTermsClientMetadataSchema = z.object({
  browserLanguage: z.string().trim().max(64).optional(),
  languages: z.array(z.string().trim().max(64)).max(16).optional(),
  platform: z.string().trim().max(128).optional(),
  screenWidth: z.number().int().min(0).max(32768).optional(),
  screenHeight: z.number().int().min(0).max(32768).optional(),
  viewportWidth: z.number().int().min(0).max(32768).optional(),
  viewportHeight: z.number().int().min(0).max(32768).optional(),
  colorDepth: z.number().int().min(0).max(128).optional(),
  devicePixelRatio: z.number().min(0).max(16).optional(),
  hardwareConcurrency: z.number().int().min(0).max(1024).optional(),
  maxTouchPoints: z.number().int().min(0).max(256).optional(),
  cookiesEnabled: z.boolean().optional(),
  clientSignaturePreviewSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
}).strict()
export type FinanceTermsClientMetadata = z.infer<typeof FinanceTermsClientMetadataSchema>

export const AcceptFinanceTermsRequestSchema = z.object({
  termsVersion: z.string().trim().min(1).max(64),
  uiLocale: z.string().trim().min(2).max(32),
  clientTimezone: z.string().trim().min(1).max(64),
  surface: FinanceTermsSurfaceSchema.default('web_admin'),
  pageUrl: z.string().trim().max(512).nullable().optional(),
  clientMetadata: FinanceTermsClientMetadataSchema.default({}),
  acknowledgements: FinanceTermsAcknowledgementsInputSchema,
}).strict()
export type AcceptFinanceTermsRequest = z.infer<typeof AcceptFinanceTermsRequestSchema>

export const FinanceTermsClauseSchema = z.object({
  id: z.string().min(1),
  heading: z.string().min(1),
  body: z.string().min(1),
  jurisdiction: z.enum(['general', 'uk', 'cz', 'audit']),
}).strict()
export type FinanceTermsClause = z.infer<typeof FinanceTermsClauseSchema>

export const FinanceTermsDocumentSchema = z.object({
  version: z.string().min(1).max(64),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  clauses: z.array(FinanceTermsClauseSchema).min(1),
}).strict()
export type FinanceTermsDocument = z.infer<typeof FinanceTermsDocumentSchema>

export const FinanceTermsStatusSchema = z.object({
  accepted: z.boolean(),
  currentVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptedVersion: z.string().min(1).max(64).nullable(),
  acceptedAt: z.string().datetime().nullable(),
  acceptanceId: z.string().uuid().nullable(),
  acceptanceDigestSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  document: FinanceTermsDocumentSchema,
}).strict()
export type FinanceTermsStatus = z.infer<typeof FinanceTermsStatusSchema>

export const FinanceTermsAcceptanceRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  teamId: z.string().uuid().nullable(),
  userId: z.string().uuid(),
  userEmail: z.string().min(1).max(320),
  userDisplayName: z.string().max(256).nullable(),
  uoaSub: z.string().max(256).nullable(),
  termsVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptedAt: z.string().datetime(),
  ipAddress: z.string().min(1).max(64),
  forwardedFor: z.string().max(256).nullable(),
  userAgent: z.string().max(512),
  acceptLanguage: z.string().max(256).nullable(),
  uiLocale: z.string().min(1).max(32),
  clientTimezone: z.string().min(1).max(64),
  surface: FinanceTermsSurfaceSchema,
  pageUrl: z.string().max(512).nullable(),
  browserSignatureHash: z.string().regex(/^[0-9a-f]{64}$/),
  clientMetadata: FinanceTermsClientMetadataSchema,
  acknowledgements: FinanceTermsAcknowledgementsRecordSchema,
  acceptanceDigestSha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()
export type FinanceTermsAcceptanceRecord = z.infer<typeof FinanceTermsAcceptanceRecordSchema>

export const AcceptFinanceTermsResponseSchema = z.object({
  accepted: z.literal(true),
  currentVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptedVersion: z.string().min(1).max(64),
  acceptedAt: z.string().datetime(),
  acceptanceId: z.string().uuid(),
  acceptanceDigestSha256: z.string().regex(/^[0-9a-f]{64}$/),
  receipt: FinanceTermsAcceptanceRecordSchema,
}).strict()
export type AcceptFinanceTermsResponse = z.infer<typeof AcceptFinanceTermsResponseSchema>

export const FinanceTermsAcceptanceListResponseSchema = z.object({
  currentVersion: z.string().min(1).max(64),
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  acceptances: z.array(FinanceTermsAcceptanceRecordSchema),
}).strict()
export type FinanceTermsAcceptanceListResponse = z.infer<typeof FinanceTermsAcceptanceListResponseSchema>
