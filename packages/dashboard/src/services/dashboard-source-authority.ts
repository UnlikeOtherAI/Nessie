import { createHash } from 'node:crypto'
import type { DashboardDataSource, Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { captureHumanAuthorityReference, prepareActorHumanAuthority, prepareSavedActorHumanAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { resolveDashboardActor } from './dashboard-actor.js'
import { DashboardServiceError } from './dashboard-errors.js'
import type { DashboardContext } from './dashboards.js'

type Db = PrismaClient | Prisma.TransactionClient
export const dashboardSourceConfigurationDigest = (source: Pick<DashboardDataSource,
  'origin' | 'path' | 'queryParams' | 'transform' | 'outputColumns'
  | 'credentialRef' | 'credentialMode' | 'credentialHeader'>): string =>
  createHash('sha256').update(JSON.stringify([source.origin, source.path,
    source.queryParams, source.transform, source.outputColumns,
    source.credentialRef, source.credentialMode, source.credentialHeader])).digest('hex')

const unavailable = () => new DashboardServiceError(403, 'SOURCE_AUTHORITY_UNAVAILABLE',
  'Save this source again with current access. A saved credential must be entered again.')

/** Called under the source transaction; the caller's receipt is never serialized. */
export const captureDashboardSourceEpoch = async (
  context: DashboardContext, source: DashboardDataSource,
) => {
  const actor = await resolveDashboardActor(context.prisma, {
    ...context.actor, teamId: source.teamId,
  })
  if (!actor || !source.teamId) throw unavailable()
  const sourceActor = actor.sourceActor ?? AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: actor.userId },
    tenant: { organizationId: actor.organizationId, teamId: source.teamId },
    actionContext: { requestId: 'dashboard-source-save' },
  })
  const epoch = await context.prisma.dashboardSourceAuthorityEpoch.create({ data: {
    sourceId: source.id, organizationId: source.organizationId, teamId: source.teamId,
    userId: actor.userId, authorizerOrigin: captureHumanAuthorityReference(sourceActor),
    configurationDigest: dashboardSourceConfigurationDigest(source),
    credentialRef: source.credentialRef, credentialMode: source.credentialMode,
    credentialHeader: source.credentialHeader,
  } })
  await context.prisma.dashboardDataSource.update({ where: { id: source.id }, data: {
    currentAuthorityEpochId: epoch.id, refreshAttemptId: null, claimedAt: null,
    authorityUserId: actor.userId, etag: null, lastModified: null, lastValidatedAt: null,
    lastErrorCode: 'SOURCE_REFRESH_REQUIRED', consecutiveFailures: 0,
    nextRunAt: source.refreshMode === 'interval' ? new Date() : null,
  } })
  return epoch
}

const preparedAuthority = Symbol('dashboard-source-authority')
type PreparedBinding = Readonly<{ sourceId: string; epochId: string; actor: AuthorizedActionContext }>
export type PreparedDashboardSourceAuthority = {
  readonly [preparedAuthority]: PreparedBinding
  readonly sourceId: string; readonly epochId: string
}

const canUseOriginalSource = async (prisma: Db, source: DashboardDataSource,
  actor: AuthorizedActionContext, userId: string): Promise<boolean> => {
  if (!await resolveDashboardActor(prisma, { organizationId: source.organizationId,
    userId, sourceActor: actor, teamId: source.teamId })) return false
  if (source.createdBy !== userId && !await prisma.dashboardGrant.count({ where: {
    organizationId: source.organizationId, resourceType: 'dashboard_source', resourceId: source.id,
    subjectType: 'user', subjectId: userId, revokedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  } })) return false
  // The explicit local adapter preserves the original refresh membership rule.
  return Boolean(actor.actionContext.uoaIdentity) || await prisma.team.count({ where: {
    id: source.teamId ?? '', project: { organizationId: source.organizationId },
    members: { some: { userId } },
  } }) > 0
}

/** Network admission happens here, before locks and before credential resolution. */
export const prepareDashboardSourceAuthority = async (
  prisma: Db, source: DashboardDataSource,
  owner: { admission?: HumanAuthorityAdmission; reader?: AuthorizedActionContext },
): Promise<PreparedDashboardSourceAuthority> => {
  const epoch = source.currentAuthorityEpochId
    ? await prisma.dashboardSourceAuthorityEpoch.findUnique({ where: { id: source.currentAuthorityEpochId } }) : null
  if (!epoch || !source.teamId || source.archivedAt || epoch.sourceId !== source.id
    || epoch.organizationId !== source.organizationId || epoch.teamId !== source.teamId
    || epoch.userId !== source.authorityUserId
    || epoch.credentialRef !== source.credentialRef || epoch.credentialMode !== source.credentialMode
    || epoch.credentialHeader !== source.credentialHeader
    || epoch.configurationDigest !== dashboardSourceConfigurationDigest(source)) throw unavailable()
  const parsed = AuthorizedActionContextSchema.safeParse(epoch.authorizerOrigin)
  if (!parsed.success) throw unavailable()
  const original = parsed.data
  const prepared = owner.reader ? await prepareSavedActorHumanAuthority(owner.reader, original)
    : owner.admission ? await prepareActorHumanAuthority(owner.admission, original) : null
  if (prepared?.decision.status === 'unavailable') throw new DashboardServiceError(503,
    'SOURCE_AUTHORITY_UNAVAILABLE', 'Source access is temporarily unavailable. Try again.')
  // Explicit local ownership still uses the live local membership path.
  const organization = await prisma.organization.findUnique({ where: { id: source.organizationId },
    select: { externalOrgId: true } })
  const actor = prepared?.actorContext ?? (organization?.externalOrgId === null ? original : undefined)
  if (!actor || !await canUseOriginalSource(prisma, source, actor, epoch.userId)) throw unavailable()
  const binding = Object.freeze({ sourceId: source.id, epochId: epoch.id, actor })
  const result = Object.freeze({ sourceId: source.id, epochId: epoch.id, [preparedAuthority]: binding })
  return result
}

/** Same transaction as accepting bytes, freshness, health or credential use; no HTTP. */
export const consumeDashboardSourceAuthority = async (
  prisma: Db, prepared: PreparedDashboardSourceAuthority, attemptId?: string,
): Promise<DashboardDataSource> => {
  const binding = prepared?.[preparedAuthority]
  if (!binding || binding.sourceId !== prepared.sourceId || binding.epochId !== prepared.epochId) throw unavailable()
  await prisma.$queryRaw`SELECT id FROM dashboard_data_sources WHERE id = ${prepared.sourceId}::uuid FOR UPDATE`
  const source = await prisma.dashboardDataSource.findUnique({ where: { id: prepared.sourceId } })
  const epoch = await prisma.dashboardSourceAuthorityEpoch.findUnique({ where: { id: prepared.epochId } })
  if (!source || !epoch || epoch.sourceId !== source.id
    || epoch.organizationId !== source.organizationId || epoch.teamId !== source.teamId
    || source.archivedAt || source.currentAuthorityEpochId !== epoch.id
    || (attemptId && (source.refreshAttemptId !== attemptId || !source.claimedAt))
    || epoch.userId !== source.authorityUserId
    || epoch.credentialRef !== source.credentialRef || epoch.credentialMode !== source.credentialMode
    || epoch.credentialHeader !== source.credentialHeader
    || epoch.configurationDigest !== dashboardSourceConfigurationDigest(source)
    || !await canUseOriginalSource(prisma, source, binding.actor, epoch.userId)) throw unavailable()
  return source
}
