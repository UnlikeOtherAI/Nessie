import { createHash, timingSafeEqual } from 'node:crypto'
import type {
  FinanceTermsAcknowledgementsRecord,
  FinanceTermsClientMetadata,
} from '@nessie/schemas/finance-terms'

/** Strip query string and fragment so URL tokens or IDs are never persisted. */
export const sanitizePagePath = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed)
      return parsed.pathname.slice(0, 512) || '/'
    }
  } catch {
    // Fall through to plain path stripping.
  }
  const withoutQuery = trimmed.split(/[?#]/, 1)[0]?.trim() ?? ''
  if (!withoutQuery) return null
  return withoutQuery.slice(0, 512)
}

/** Deterministic code-point JSON serialization (locale-independent). */
const canonicalStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`
}

/**
 * Deterministic hash of standard server-observed HTTP request headers ONLY.
 * No terminal-equipment fingerprinting attributes are read or hashed.
 */
export const computeBrowserSignatureHash = (input: {
  userAgent: string
  acceptLanguage: string | null
  clientMetadata?: FinanceTermsClientMetadata
}): string => {
  const canonical = canonicalStringify({
    userAgent: input.userAgent,
    acceptLanguage: input.acceptLanguage ?? '',
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

export type FinanceTermsAcceptanceDigestInput = {
  id?: string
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
    ...(input.id ? { id: input.id } : {}),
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
    ...(record.id ? { id: record.id } : {}),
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
