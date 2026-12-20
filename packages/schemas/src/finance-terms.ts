import { z } from 'zod'

export const CURRENT_FINANCE_TERMS_VERSION = '2026-12-20.v1' as const
export const CURRENT_FINANCE_TERMS_EFFECTIVE_DATE = '2026-12-20' as const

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
  termsContentSha256: z.string().regex(/^[0-9a-f]{64}$/),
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

/**
 * Single authoritative legal text for the active Finance & CFO Terms & Legal
 * Disclaimer. Both API and Worker compute CURRENT_FINANCE_TERMS_SHA256 from
 * FINANCE_TERMS_CANONICAL_PAYLOAD so both enforce the exact same document.
 */
export const FINANCE_TERMS_CLAUSES: readonly FinanceTermsClause[] = [
  {
    id: 'software_tool_only',
    jurisdiction: 'general',
    heading: 'Software and AI workflow tool only — not a financial, tax, accounting, or audit service',
    body:
      'Nessie (operated by UnlikeOtherAI) is a software and AI workflow tool only. UnlikeOtherAI and Nessie '
      + 'are not a financial services firm, not a financial advisor, not an accounting or audit firm, and not '
      + 'a tax advisor. Nothing generated by the Finance section or the CFO agent constitutes regulated '
      + 'financial advice, investment advice, tax advice, legal advice, statutory accounting representation, '
      + 'or an audit opinion.',
  },
  {
    id: 'uk_regulatory_status',
    jurisdiction: 'uk',
    heading: 'United Kingdom regulatory disclaimer (FSMA 2000 / FCA)',
    body:
      'In the United Kingdom, UnlikeOtherAI / Nessie is not authorised or regulated by the Financial Conduct '
      + 'Authority (FCA) under the Financial Services and Markets Act 2000 (FSMA 2000, s.19) and does not '
      + 'carry on any regulated activity, provide regulated financial or investment advice, perform statutory '
      + 'audits, or act as an authorised tax or accounting agent.',
  },
  {
    id: 'cz_regulatory_status',
    jurisdiction: 'cz',
    heading: 'Czech Republic regulatory disclaimer (KDP ČR / ČNB)',
    body:
      'In the Czech Republic, UnlikeOtherAI / Nessie is not a registered tax advisor (daňový poradce under '
      + 'Act No. 523/1992 Sb. / Komora daňových poradců ČR), not a statutory auditor (auditor under Act No. '
      + '93/2009 Sb.), not an accounting firm licensed under the Trade Licensing Act (živnostenský zákon, '
      + 'Act No. 455/1991 Sb.), and is not supervised by the Czech National Bank (Česká národní banka, ČNB).',
  },
  {
    id: 'user_sole_responsibility',
    jurisdiction: 'general',
    heading: 'Your sole and final legal responsibility',
    body:
      'You — and, where applicable, your business, statutory body (statutární orgán), or appointed qualified '
      + 'accountant or tax advisor — hold sole and final legal responsibility for reviewing and verifying '
      + 'every calculation, figure, ledger entry, invoice, receipt, payroll figure, and tax return, and for '
      + 'submitting accurate and timely filings and payments to HMRC, Companies House, Finanční správa ČR, '
      + 'ČSSZ, health insurance funds, or any other government or regulatory authority.',
  },
  {
    id: 'ai_mistakes_human_review',
    jurisdiction: 'general',
    heading: 'AI mistakes warning and mandatory competent-human review',
    body:
      'AI agents, although highly capable, can and do make mistakes (including miscalculations, '
      + 'misclassifications, outdated rules, or extraction errors). Every output, number, and draft MUST '
      + 'always be reviewed and verified by a competent human before relying on it or submitting anything '
      + 'to any authority.',
  },
  {
    id: 'liability_limits_and_carveouts',
    jurisdiction: 'general',
    heading: 'Limitation of liability, mandatory statutory carve-outs, and opt-out',
    body:
      'To the fullest extent permitted by applicable law, UnlikeOtherAI / Nessie takes no responsibility and '
      + 'accepts no liability for any financial loss, tax penalty, surcharge, interest, missed deadline, or '
      + 'error arising from reliance on Finance tools or the CFO agent. Nothing in these terms limits or '
      + 'excludes any liability that cannot lawfully be limited or excluded under applicable law, including: '
      + '(a) in the United Kingdom, liability for fraud, fraudulent misrepresentation, or death or personal '
      + 'injury caused by negligence under the UK Unfair Contract Terms Act 1977 (UCTA 1977 s.2). Subject to '
      + 'the requirement of reasonableness under UCTA 1977 s.2(2) and without affecting mandatory statutory '
      + 'rights under the Consumer Rights Act 2015 (including s.57) or applicable Scots law; and '
      + '(b) in the Czech Republic, liability for harm caused intentionally, by gross negligence, or to '
      + 'natural rights, and any non-waivable protection afforded to a weaker party (slabší strana), under '
      + 'Section 2898 of the Czech Civil Code (Act No. 89/2012 Sb.). '
      + 'If you do not agree with these terms, do not use Finance or the CFO agent.',
  },
  {
    id: 'evidentiary_audit_log',
    jurisdiction: 'audit',
    heading: 'Immutable evidentiary audit log and privacy notice (GDPR / UK GDPR Art. 5, 7, 13)',
    body:
      'Purpose and lawful basis: To maintain verifiable legal proof of your explicit agreement to these '
      + 'contractual disclaimers and to establish, exercise, or defend legal claims under GDPR and UK GDPR '
      + '(Art. 5, Art. 6(1)(c) legal obligation, Art. 6(1)(f) legitimate interest, Art. 7, and Art. 13), '
      + 'accepting these terms records an immutable, append-only audit entry. '
      + 'Minimal metadata scope: The entry stores only your account identifier, email address, display name, '
      + 'UOA subject identifier, organisation and team identifiers, server UTC timestamp, IP address, '
      + 'forwarded-for header, user agent, Accept-Language header, UI locale, timezone, surface, page URL, '
      + 'minimal browser/device technical attributes (hashed into a browser signature), your four explicit '
      + 'acknowledgements, and the cryptographic SHA-256 digests of these terms and your acceptance receipt. '
      + 'Retention and immutability: Records are stored append-only at the database layer (cannot be modified '
      + 'or deleted) and retained for the applicable statutory limitation and audit period.',
  },
] as const

export const CANONICAL_FINANCE_TERMS_CLAUSES = FINANCE_TERMS_CLAUSES

export const FINANCE_TERMS_DOCUMENT = {
  version: CURRENT_FINANCE_TERMS_VERSION,
  effectiveDate: CURRENT_FINANCE_TERMS_EFFECTIVE_DATE,
  clauses: FINANCE_TERMS_CLAUSES,
} as const

export const FINANCE_TERMS_CANONICAL_PAYLOAD = JSON.stringify(FINANCE_TERMS_DOCUMENT)
