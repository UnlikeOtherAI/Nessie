import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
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
  type FinanceTermsAcknowledgementsRecord,
  type FinanceTermsClientMetadata,
  type FinanceTermsStatus,
  type FinanceTermsSurface,
} from '@nessie/schemas/finance-terms'
import {
  CURRENT_FINANCE_TERMS_SHA256,
  CURRENT_FINANCE_TERMS_VERSION,
  getFinanceTermsDocument,
} from './content.js'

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

const canonicalStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`
}

export const computeBrowserSignatureHash = (input: {
  clientMetadata: FinanceTermsClientMetadata
  userAgent: string
  acceptLanguage: string | null
}): string => {
  const attributes: FinanceTermsClientMetadata = { ...input.clientMetadata }
  delete attributes.clientSignaturePreviewSha256
  const canonical = canonicalStringify({
    attributes,
    userAgent: input.userAgent,
    acceptLanguage: input.acceptLanguage ?? '',
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

export type FinanceTermsAcceptanceDigestInput = {
  userId: string
  userEmail: string
  userDisplayName: string | null
  uoaSub: string | null
  organizationId: string
  teamId: string | null
  termsVersion: string
  termsContentSha256: string
  acceptedAt: Date | string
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
}

export const computeAcceptanceDigestSha256 = (
  input: FinanceTermsAcceptanceDigestInput,
): string => {
  const acceptedAtIso = input.acceptedAt instanceof Date
    ? input.acceptedAt.toISOString()
    : input.acceptedAt
  const payload = canonicalStringify({
    userId: input.userId,
    userEmail: input.userEmail,
    userDisplayName: input.userDisplayName ?? null,
    uoaSub: input.uoaSub ?? null,
    organizationId: input.organizationId,
    teamId: input.teamId ?? null,
    termsVersion: input.termsVersion,
    termsContentSha256: input.termsContentSha256,
    acceptedAt: acceptedAtIso,
    ipAddress: input.ipAddress,
    forwardedFor: input.forwardedFor ?? null,
    userAgent: input.userAgent,
    acceptLanguage: input.acceptLanguage ?? null,
    uiLocale: input.uiLocale,
    clientTimezone: input.clientTimezone,
    surface: input.surface,
    pageUrl: input.pageUrl ?? null,
    browserSignatureHash: input.browserSignatureHash,
    clientMetadataJson: input.clientMetadataJson === undefined ? null : input.clientMetadataJson,
    acknowledgementsJson: input.acknowledgementsJson === undefined ? null : input.acknowledgementsJson,
  })
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

export type VerifiableFinanceTermsRecord = Omit<
  FinanceTermsAcceptanceDigestInput,
  'clientMetadataJson' | 'acknowledgementsJson'
> & {
  acceptanceDigestSha256: string
  clientMetadataJson?: unknown
  clientMetadata?: FinanceTermsClientMetadata
  acknowledgementsJson?: unknown
  acknowledgements?: FinanceTermsAcknowledgementsRecord
}

export const verifyFinanceTermsAcceptanceDigest = (
  record: VerifiableFinanceTermsRecord,
): boolean => {
  if (
    typeof record.acceptanceDigestSha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(record.acceptanceDigestSha256)
  ) {
    return false
  }
  const clientMetadataJson =
    record.clientMetadataJson !== undefined
      ? record.clientMetadataJson
      : (record.clientMetadata ?? {})
  const acknowledgementsJson =
    record.acknowledgementsJson !== undefined
      ? record.acknowledgementsJson
      : (record.acknowledgements ?? {})
  const expected = computeAcceptanceDigestSha256({
    userId: record.userId,
    userEmail: record.userEmail,
    userDisplayName: record.userDisplayName,
    uoaSub: record.uoaSub,
    organizationId: record.organizationId,
    teamId: record.teamId,
    termsVersion: record.termsVersion,
    termsContentSha256: record.termsContentSha256,
    acceptedAt: record.acceptedAt,
    ipAddress: record.ipAddress,
    forwardedFor: record.forwardedFor,
    userAgent: record.userAgent,
    acceptLanguage: record.acceptLanguage,
    uiLocale: record.uiLocale,
    clientTimezone: record.clientTimezone,
    surface: record.surface,
    pageUrl: record.pageUrl,
    browserSignatureHash: record.browserSignatureHash,
    clientMetadataJson,
    acknowledgementsJson,
  })
  return timingSafeEqual(
    Buffer.from(expected, 'hex'),
    Buffer.from(record.acceptanceDigestSha256, 'hex'),
  )
}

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

const serializeAcceptance = (row: AcceptanceRow): FinanceTermsAcceptanceRecord =>
  FinanceTermsAcceptanceRecordSchema.parse({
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
    ipAddress: row.ipAddress,
    forwardedFor: row.forwardedFor,
    userAgent: row.userAgent,
    acceptLanguage: row.acceptLanguage,
    uiLocale: row.uiLocale,
    clientTimezone: row.clientTimezone,
    surface: FinanceTermsSurfaceSchema.parse(row.surface),
    pageUrl: row.pageUrl,
    browserSignatureHash: row.browserSignatureHash,
    clientMetadata: FinanceTermsClientMetadataSchema.parse(row.clientMetadataJson ?? {}),
    acknowledgements: FinanceTermsAcknowledgementsRecordSchema.parse(row.acknowledgementsJson),
    acceptanceDigestSha256: row.acceptanceDigestSha256,
  })

export async function requireFinanceTermsAccepted(
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: { organizationId: string; userId: string },
): Promise<{ id: string; termsVersion: string; termsContentSha256: string; acceptedAt: Date }> {
  const acceptance = await prisma.financeTermsAcceptance.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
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
  input: { organizationId: string; userId: string },
): Promise<FinanceTermsStatus> {
  const currentAcceptance = await prisma.financeTermsAcceptance.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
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
    termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
    acceptedVersion: latest?.termsVersion ?? null,
    acceptedAt: latest ? latest.acceptedAt.toISOString() : null,
    acceptanceId: latest?.id ?? null,
    acceptanceDigestSha256: latest?.acceptanceDigestSha256 ?? null,
    document: getFinanceTermsDocument(),
  })
}

export type AcceptFinanceTermsServiceInput = {
  organizationId: string
  teamId?: string | null
  userId: string
  termsVersion: string
  termsContentSha256: string
  uiLocale: string
  clientTimezone: string
  surface: FinanceTermsSurface
  pageUrl?: string | null
  ipAddress: string
  forwardedFor?: string | null
  userAgent: string
  acceptLanguage?: string | null
  clientMetadata: FinanceTermsClientMetadata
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
  if (input.termsContentSha256 !== CURRENT_FINANCE_TERMS_SHA256) {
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
    || ack.liabilityLimitsAndAuditLogConsent !== true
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

  // Server UTC timestamp ONLY — never trusted from the client.
  const acceptedAt = input.now ?? new Date()
  const acceptedAtIso = acceptedAt.toISOString()
  const userEmail = requireTruncated(user.email ?? user.uoaSub, 320, user.id)
  const userDisplayName = truncate(user.displayName, 256)
  const uoaSub = truncate(user.uoaSub, 256)
  const ipAddress = requireTruncated(input.ipAddress, 64, 'unknown')
  const forwardedFor = truncate(input.forwardedFor, 256)
  const userAgent = requireTruncated(input.userAgent, 512, 'unknown')
  const acceptLanguage = truncate(input.acceptLanguage, 256)
  const uiLocale = requireTruncated(input.uiLocale, 32, 'en-GB')
  const clientTimezone = requireTruncated(input.clientTimezone, 64, 'UTC')
  const pageUrl = truncate(input.pageUrl, 512)
  const sanitizedMetadata = FinanceTermsClientMetadataSchema.parse(input.clientMetadata)
  const browserSignatureHash = computeBrowserSignatureHash({
    clientMetadata: sanitizedMetadata,
    userAgent,
    acceptLanguage,
  })
  const teamId = input.teamId ?? null
  const acceptanceDigestSha256 = computeAcceptanceDigestSha256({
    userId: user.id,
    userEmail,
    userDisplayName,
    uoaSub,
    organizationId: input.organizationId,
    teamId,
    termsVersion: CURRENT_FINANCE_TERMS_VERSION,
    termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
    acceptedAt: acceptedAtIso,
    ipAddress,
    forwardedFor,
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
      id: randomUUID(),
      organizationId: input.organizationId,
      teamId,
      userId: user.id,
      userEmail,
      userDisplayName,
      uoaSub,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
      termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
      acceptedAt,
      ipAddress,
      forwardedFor,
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

  const receipt = serializeAcceptance(created)
  return AcceptFinanceTermsResponseSchema.parse({
    accepted: true,
    currentVersion: CURRENT_FINANCE_TERMS_VERSION,
    termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
    acceptedVersion: receipt.termsVersion,
    acceptedAt: receipt.acceptedAt,
    acceptanceId: receipt.id,
    acceptanceDigestSha256: receipt.acceptanceDigestSha256,
    receipt,
  })
}

export async function listFinanceTermsAcceptances(
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: { organizationId: string; userId?: string; limit?: number },
): Promise<FinanceTermsAcceptanceListResponse> {
  const take = Math.max(1, Math.min(200, input.limit ?? 100))
  const rows = await prisma.financeTermsAcceptance.findMany({
    where: {
      organizationId: input.organizationId,
      ...(input.userId ? { userId: input.userId } : {}),
    },
    orderBy: { acceptedAt: 'desc' },
    take,
  })
  return FinanceTermsAcceptanceListResponseSchema.parse({
    currentVersion: CURRENT_FINANCE_TERMS_VERSION,
    termsContentSha256: CURRENT_FINANCE_TERMS_SHA256,
    acceptances: rows.map(serializeAcceptance),
  })
}
