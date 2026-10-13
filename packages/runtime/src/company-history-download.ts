import type { PrismaClient } from '@prisma/client'
import { assertCompanyHistoryReadable, resolveCompanyHistoryPolicy, type CompanyHistoryPolicy } from './company-history.js'
import { SIGNED_DOWNLOAD_EXPIRY_SECONDS } from './files/download.js'

/** A bearer URL cannot extend an authority receipt or a source's fourteen-day edge. */
export const companyHistoryDownloadLifetime = (policy: CompanyHistoryPolicy, sourceCreatedAt: Date,
  now = Date.now()): number => {
  if (policy.kind === 'local') return SIGNED_DOWNLOAD_EXPIRY_SECONDS
  if (!policy.validUntil || policy.validUntil.getTime() <= now) {
    assertCompanyHistoryReadable({ kind: 'unavailable', since: new Date(now - 14 * 24 * 60 * 60_000) }, sourceCreatedAt, now)
    return 0
  }
  assertCompanyHistoryReadable(policy, sourceCreatedAt, now)
  const sourceDeadline = policy.since ? sourceCreatedAt.getTime() + 14 * 24 * 60 * 60_000 : Infinity
  return Math.max(0, Math.min(SIGNED_DOWNLOAD_EXPIRY_SECONDS,
    Math.floor((Math.min(policy.validUntil.getTime(), sourceDeadline) - now) / 1000)))
}

export const resolveCompanyMessageDownloadLifetime = async (prisma: PrismaClient,
  organizationId: string, messageId: string): Promise<number | null> => {
  const source = await prisma.message.findFirst({ where: { id: messageId, deletedAt: null,
    thread: { channel: { organizationId } } }, select: { createdAt: true } })
  if (!source) return null
  return companyHistoryDownloadLifetime(await resolveCompanyHistoryPolicy(prisma, organizationId), source.createdAt)
}
