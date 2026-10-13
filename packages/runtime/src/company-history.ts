import { Prisma, type PrismaClient } from '@prisma/client'
import { commercialClientFor, createCommercialClient, type CommercialClientDeps } from './uoa-commercial-client.js'
import { isUoaDeploymentConfigured } from './uoa-live-entitlements.js'

export type CompanyHistoryPolicy = (
  | { kind: 'local' | 'full'; since: null }
  | { kind: 'limited'; since: Date }
  | { kind: 'unavailable'; since: Date }) & { validUntil?: Date }

/** One product history decision; every consumer still applies its own team and disclosure ACL. */
export const resolveCompanyHistoryPolicy = async (
  prisma: Pick<PrismaClient, 'organization'>, organizationId: string,
  deps: CommercialClientDeps = {},
): Promise<CompanyHistoryPolicy> => {
  const now = deps.now?.() ?? Date.now()
  const recent = new Date(now - 14 * 24 * 60 * 60_000)
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return { kind: 'unavailable', since: recent }
  if (!organization.externalOrgId && !isUoaDeploymentConfigured(deps.env)) return { kind: 'local', since: null }
  if (!organization.externalOrgId) return { kind: 'unavailable', since: recent }
  try {
    const client = Object.keys(deps).length ? createCommercialClient(deps) : commercialClientFor(prisma)
    const entitlement = await client.entitlement(organization.externalOrgId)
    const validUntil = new Date(entitlement.valid_until)
    return entitlement.full_access ? { kind: 'full', since: null, validUntil } : { kind: 'limited', since: recent, validUntil }
  } catch {
    // No unknown response is interpreted as paid access. Recent text remains available;
    // the distinct unavailable state is not a free assignment or a deletion policy.
    return { kind: 'unavailable', since: recent }
  }
}

/** A request may wait on database work after resolving its receipt. Never extend that receipt. */
export const effectiveCompanyHistoryPolicy = (
  policy: CompanyHistoryPolicy, now = Date.now(),
): CompanyHistoryPolicy =>
  policy.kind !== 'local' && policy.validUntil && policy.validUntil.getTime() <= now
    ? { kind: 'unavailable', since: new Date(now - 14 * 24 * 60 * 60_000) } : policy

export const companyMessageHistoryWhere = (
  policy: CompanyHistoryPolicy, now = Date.now(),
): Prisma.MessageWhereInput => {
  const createdAt = companyHistoryCreatedAtWhere(policy, now)
  return createdAt ? { createdAt } : {}
}

/** Model-neutral date filter for stored chunks and steering inputs as well as messages. */
export const companyHistoryCreatedAtWhere = (
  policy: CompanyHistoryPolicy, now = Date.now(),
): { gte: Date } | undefined => {
  const effective = effectiveCompanyHistoryPolicy(policy, now)
  return effective.since ? { gte: effective.since } : undefined
}

export const companyHistorySql = (
  policy: CompanyHistoryPolicy, qualifiedColumn: string, now = Date.now(),
): Prisma.Sql => {
  if (!/^[a-z][a-z0-9_]*\."?[a-z][a-z0-9_]*"?$/.test(qualifiedColumn)) {
    throw new Error('INVALID_HISTORY_COLUMN')
  }
  const effective = effectiveCompanyHistoryPolicy(policy, now)
  return effective.since ? Prisma.sql`${Prisma.raw(qualifiedColumn)} >= ${effective.since}` : Prisma.sql`TRUE`
}

export const companyCanReadHistory = (policy: CompanyHistoryPolicy, createdAt: Date, now = Date.now()): boolean => {
  const effective = effectiveCompanyHistoryPolicy(policy, now)
  return effective.since === null || createdAt >= effective.since
}

export class CompanyHistoryReadError extends Error {
  readonly statusCode: number
  readonly code: string
  constructor(policy: CompanyHistoryPolicy) {
    super(policy.kind === 'unavailable' ? 'Older history access could not be checked. Please try again.'
      : 'Older history is available when your organisation subscribes.')
    this.statusCode = policy.kind === 'unavailable' ? 503 : 404
    this.code = policy.kind === 'unavailable' ? 'HISTORY_ACCESS_UNAVAILABLE' : 'HISTORY_NOT_AVAILABLE'
  }
}

export const assertCompanyHistoryReadable = (policy: CompanyHistoryPolicy, createdAt: Date, now = Date.now()): void => {
  const effective = effectiveCompanyHistoryPolicy(policy, now)
  if (!companyCanReadHistory(effective, createdAt, now)) throw new CompanyHistoryReadError(effective)
}

export const resolveThreadHistoryPolicy = async (
  prisma: PrismaClient, threadId: string,
): Promise<CompanyHistoryPolicy> => {
  const thread = await prisma.thread.findUnique({ where: { id: threadId },
    select: { channel: { select: { organizationId: true } } } })
  return thread ? resolveCompanyHistoryPolicy(prisma, thread.channel.organizationId)
    : { kind: 'unavailable', since: new Date() }
}
