import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AcceptFinanceTermsResponseSchema,
  FinanceTermsAcceptanceListResponseSchema,
  FinanceTermsAcceptanceRecordSchema,
  FinanceTermsAcknowledgementsRecordSchema,
  FinanceTermsClientMetadataSchema,
  FinanceTermsStatusSchema,
  FinanceTermsSurfaceSchema,
  type AcceptFinanceTermsResponse,
  type FinanceTermsAcceptanceListResponse,
  type FinanceTermsAcceptanceRecord,
  type FinanceTermsAcknowledgementsInput,
  type FinanceTermsClientMetadata,
  type FinanceTermsLanguage,
  type FinanceTermsStatus,
  type FinanceTermsSurface,
} from '@nessie/schemas/finance-terms'
import {
  ACTIVE_FINANCE_TERMS_SHA256_LIST,
  CURRENT_FINANCE_TERMS_SHA256,
  CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE,
  CURRENT_FINANCE_TERMS_VERSION,
  getFinanceTermsDocument,
  resolveFinanceTermsLanguage,
} from './content.js'
import {
  computeAcceptanceDigestSha256,
  computeBrowserSignatureHash,
  sanitizePagePath,
  verifyFinanceTermsAcceptanceDigest,
  type FinanceTermsAcceptanceDigestInput,
  type VerifiableFinanceTermsRecord,
} from './digest.js'

export {
  computeAcceptanceDigestSha256,
  computeBrowserSignatureHash,
  sanitizePagePath,
  verifyFinanceTermsAcceptanceDigest,
  type FinanceTermsAcceptanceDigestInput,
  type VerifiableFinanceTermsRecord,
}

export type FinanceTermsErrorCode =
  | 'version_mismatch'
  | 'content_hash_mismatch'
  | 'acknowledgements_incomplete'
  | 'user_not_found'

export class FinanceTermsError extends Error {
  constructor(
    readonly code: FinanceTermsErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'FinanceTermsError'
  }
}

export class FinanceTermsRequiredError extends Error {
  readonly code = 'FINANCE_TERMS_REQUIRED' as const
  readonly requiredVersion = CURRENT_FINANCE_TERMS_VERSION
  readonly requiredContentSha256 = CURRENT_FINANCE_TERMS_SHA256

  constructor(message?: string) {
    super(
      message
        ?? 'You must review and accept the active Finance & CFO Terms & Legal Disclaimer '
        + `(version ${CURRENT_FINANCE_TERMS_VERSION}) before accessing Finance.`,
    )
    this.name = 'FinanceTermsRequiredError'
  }
}

const truncate = (value: string | null | undefined, max: number): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, max)
}

const requireTruncated = (
  value: string | null | undefined,
  max: number,
  fallback: string,
): string => truncate(value, max) ?? fallback

type AcceptanceRow = {
  id: string
  organizationId: string
  teamId: string | null
  userId: string
  userEmail: string
  userDisplayName: string | null
  uoaSub: string | null
  termsVersion: string
  termsContentSha256: string
  acceptedAt: Date
  ipAddress: string
  forwardedFor: string | null
  userAgent: string
  acceptLanguage: string | null
  uiLocale: string
  clientTimezone: string
  surface: string
  pageUrl: string | null
  browserSignatureHash: string
  clientMetadataJson: unknown
  acknowledgementsJson: unknown
  acceptanceDigestSha256: string
}

const serializeAcceptance = (
  row: AcceptanceRow,
  redactSecurityHeaders = false,
): FinanceTermsAcceptanceRecord => {
  const safeMeta = FinanceTermsClientMetadataSchema.safeParse(row.clientMetadataJson ?? {})
  return FinanceTermsAcceptanceRecordSchema.parse({
    id: row.id,
    organizationId: row.organizationId,
    teamId: row.teamId,
    userId: row.userId,
    userEmail: row.userEmail,
    userDisplayName: row.userDisplayName,
    uoaSub: row.uoaSub,
    termsVersion: row.termsVersion,
    termsContentSha256: row.termsContentSha256,
    acceptedAt: row.acceptedAt.toISOString(),
    ipAddress: redactSecurityHeaders ? 'redacted' : row.ipAddress,
    forwardedFor: redactSecurityHeaders ? null : row.forwardedFor,
    userAgent: redactSecurityHeaders ? 'redacted' : row.userAgent,
    acceptLanguage: redactSecurityHeaders ? null : row.acceptLanguage,
    uiLocale: row.uiLocale,
    clientTimezone: row.clientTimezone,
    surface: FinanceTermsSurfaceSchema.parse(row.surface),
    pageUrl: row.pageUrl,
    browserSignatureHash: row.browserSignatureHash,
    clientMetadata: safeMeta.success ? safeMeta.data : {},
    acknowledgements: FinanceTermsAcknowledgementsRecordSchema.parse(row.acknowledgementsJson),
    acceptanceDigestSha256: row.acceptanceDigestSha256,
  })
}

export async function requireFinanceTermsAccepted(
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: { organizationId: string; userId: string },
): Promise<{ id: string; termsVersion: string; termsContentSha256: string; acceptedAt: Date }> {
  const acceptance = await prisma.financeTermsAcceptance.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: { in: [...ACTIVE_FINANCE_TERMS_SHA256_LIST] },
    },
    orderBy: { acceptedAt: 'desc' },
    select: {
      id: true,
      termsVersion: true,
      termsContentSha256: true,
      acceptedAt: true,
    },
  })
  if (!acceptance) {
    throw new FinanceTermsRequiredError()
  }
  return acceptance
}

export async function getFinanceTermsStatus(
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: { organizationId: string; userId: string; locale?: string | null },
): Promise<FinanceTermsStatus> {
  const document = getFinanceTermsDocument(input.locale)
  const currentAcceptance = await prisma.financeTermsAcceptance.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: { in: [...ACTIVE_FINANCE_TERMS_SHA256_LIST] },
    },
    orderBy: { acceptedAt: 'desc' },
    select: {
      id: true,
      termsVersion: true,
      acceptedAt: true,
      acceptanceDigestSha256: true,
    },
  })
  const latest = currentAcceptance ?? await prisma.financeTermsAcceptance.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
    },
    orderBy: { acceptedAt: 'desc' },
    select: {
      id: true,
      termsVersion: true,
      acceptedAt: true,
      acceptanceDigestSha256: true,
    },
  })
  return FinanceTermsStatusSchema.parse({
    accepted: Boolean(currentAcceptance),
    currentVersion: CURRENT_FINANCE_TERMS_VERSION,
    termsContentSha256: document.contentSha256,
    acceptedVersion: latest?.termsVersion ?? null,
    acceptedAt: latest ? latest.acceptedAt.toISOString() : null,
    acceptanceId: latest?.id ?? null,
    acceptanceDigestSha256: latest?.acceptanceDigestSha256 ?? null,
    document,
  })
}

export type AcceptFinanceTermsServiceInput = {
  organizationId: string
  teamId?: string | null
  userId: string
  actorRole?: string | null
  termsVersion: string
  termsLanguage?: FinanceTermsLanguage
  termsContentSha256: string
  uiLocale: string
  clientTimezone: string
  surface: FinanceTermsSurface
  pageUrl?: string | null
  scrolledToEnd?: boolean
  ipAddress: string
  userAgent: string
  acceptLanguage?: string | null
  clientMetadata?: FinanceTermsClientMetadata
  acknowledgements: FinanceTermsAcknowledgementsInput
  now?: Date
}

export async function acceptFinanceTerms(
  prisma: Pick<PrismaClient, 'financeTermsAcceptance' | 'user'>,
  input: AcceptFinanceTermsServiceInput,
): Promise<AcceptFinanceTermsResponse> {
  if (input.termsVersion !== CURRENT_FINANCE_TERMS_VERSION) {
    throw new FinanceTermsError(
      'version_mismatch',
      `Finance terms version must be "${CURRENT_FINANCE_TERMS_VERSION}".`,
    )
  }
  const language: FinanceTermsLanguage = input.termsLanguage ?? resolveFinanceTermsLanguage(input.uiLocale)
  const expectedSha256 = CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE[language]
  if (input.termsContentSha256 !== expectedSha256) {
    throw new FinanceTermsError(
      'content_hash_mismatch',
      'Displayed Finance terms digest does not match the active legal text. Reload and review the latest terms.',
    )
  }
  const ack = input.acknowledgements
  if (
    ack.notFinancialService !== true
    || ack.userResponsibleForVerificationAndFiling !== true
    || ack.aiMakesMistakesHumanReviewRequired !== true
    || ack.liabilityLimitsAccepted !== true
  ) {
    throw new FinanceTermsError(
      'acknowledgements_incomplete',
      'All four mandatory Finance & CFO legal acknowledgements must be accepted.',
    )
  }

  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true, displayName: true, uoaSub: true },
  })
  if (!user) {
    throw new FinanceTermsError('user_not_found', 'Authenticated user record was not found.')
  }

  const id = randomUUID()
  const acceptedAt = input.now ?? new Date()
  const acceptedAtIso = acceptedAt.toISOString()
  const userEmail = requireTruncated(user.email ?? user.uoaSub, 320, user.id)
  const userDisplayName = truncate(user.displayName, 256)
  const uoaSub = truncate(user.uoaSub, 256)
  const ipAddress = requireTruncated(input.ipAddress, 64, 'unknown')
  const userAgent = requireTruncated(input.userAgent, 512, 'unknown')
  const acceptLanguage = truncate(input.acceptLanguage, 256)
  const uiLocale = requireTruncated(input.uiLocale, 32, 'en-GB')
  const clientTimezone = requireTruncated(input.clientTimezone, 64, 'UTC')
  const pageUrl = sanitizePagePath(input.pageUrl)
  const sanitizedMetadata = FinanceTermsClientMetadataSchema.parse({
    scrolledToEnd: input.scrolledToEnd ?? input.clientMetadata?.scrolledToEnd ?? true,
    termsLanguage: language,
    ...(input.actorRole ? { actorRole: input.actorRole.slice(0, 32) } : {}),
  })
  const browserSignatureHash = computeBrowserSignatureHash({ userAgent, acceptLanguage })
  const teamId = input.teamId ?? null
  const acceptanceDigestSha256 = computeAcceptanceDigestSha256({
    id,
    userId: user.id,
    userEmail,
    userDisplayName,
    uoaSub,
    organizationId: input.organizationId,
    teamId,
    termsVersion: CURRENT_FINANCE_TERMS_VERSION,
    termsContentSha256: expectedSha256,
    acceptedAt: acceptedAtIso,
    ipAddress,
    forwardedFor: null,
    userAgent,
    acceptLanguage,
    uiLocale,
    clientTimezone,
    surface: input.surface,
    pageUrl,
    browserSignatureHash,
    clientMetadataJson: sanitizedMetadata,
    acknowledgementsJson: ack,
  })

  const created = await prisma.financeTermsAcceptance.create({
    data: {
      id,
      organizationId: input.organizationId,
      teamId,
      userId: user.id,
      userEmail,
      userDisplayName,
      uoaSub,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: expectedSha256,
      acceptedAt,
      ipAddress,
      forwardedFor: null,
      userAgent,
      acceptLanguage,
      uiLocale,
      clientTimezone,
      surface: input.surface,
      pageUrl,
      browserSignatureHash,
      clientMetadataJson: sanitizedMetadata as Prisma.InputJsonValue,
      acknowledgementsJson: ack as Prisma.InputJsonValue,
      acceptanceDigestSha256,
    },
  })

  const receipt = serializeAcceptance(created, false)
  return AcceptFinanceTermsResponseSchema.parse({
    accepted: true,
    currentVersion: CURRENT_FINANCE_TERMS_VERSION,
    termsContentSha256: expectedSha256,
    acceptedVersion: receipt.termsVersion,
    acceptedAt: receipt.acceptedAt,
    acceptanceId: receipt.id,
    acceptanceDigestSha256: receipt.acceptanceDigestSha256,
    receipt,
  })
}

export async function listFinanceTermsAcceptances(
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: {
    organizationId: string
    teamId?: string | null
    userId?: string
    limit?: number
    includeSecurityHeaders?: boolean
  },
): Promise<FinanceTermsAcceptanceListResponse> {
  const take = Math.max(1, Math.min(200, input.limit ?? 100))
  const rows = await prisma.financeTermsAcceptance.findMany({
    where: {
      organizationId: input.organizationId,
      ...(input.teamId !== undefined ? { teamId: input.teamId } : {}),
      ...(input.userId ? { userId: input.userId } : {}),
    },
    orderBy: { acceptedAt: 'desc' },
    take,
  })
  const redact = input.includeSecurityHeaders !== true
  return FinanceTermsAcceptanceListResponseSchema.parse({
    currentVersion: CURRENT_FINANCE_TERMS_VERSION,
    termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
    acceptances: rows.map((row) => serializeAcceptance(row, redact)),
  })
}
