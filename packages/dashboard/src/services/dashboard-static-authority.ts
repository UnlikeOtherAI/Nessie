/** Static imports keep the actual importer's original authority, never a viewer's later login. */
import { createHash } from 'node:crypto'
import type { DashboardDataSource, DashboardSourceMaterial } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareSavedActorHumanAuthority } from '@nessie/runtime'
import { createDashboardMembership } from './dashboard-membership.js'
import { currentDashboardActor } from './dashboard-actor.js'
import { canReadDashboardSourceBasis } from './dashboard-source-access.js'
import { DashboardServiceError, type DashboardContext } from './dashboards.js'

const originalBinding = Symbol('static-source-original')
type Material = DashboardSourceMaterial
export type PreparedStaticSourceAuthority = {
  readonly [originalBinding]: { actor: AuthorizedActionContext; digest: string; sourceId: string }
}
const unavailable = () => new DashboardServiceError(409, 'DASHBOARD_STATIC_AUTHORITY_REQUIRED',
  'The original source authority is unavailable.')
const digest = (source: DashboardDataSource, material: Material) => createHash('sha256')
  .update(JSON.stringify([source.id, source.organizationId, source.teamId, source.createdBy,
    source.kind, source.outputColumns, material])).digest('hex')

const assertOriginal = async (context: DashboardContext, source: DashboardDataSource,
  material: Material, actor: AuthorizedActionContext) => {
  if (!source.teamId || source.archivedAt || source.kind !== 'static'
    || actor.tenant.organizationId !== source.organizationId
    || actor.tenant.teamId !== source.teamId) throw unavailable()
  const userId = actor.actionContext.effectiveUserId ?? actor.actor.actorId
  if (userId !== source.createdBy) throw unavailable()
  const original = await currentDashboardActor(context.prisma, {
    organizationId: source.organizationId, userId, role: 'member', sourceActor: actor,
  }, source.teamId)
  const membership = createDashboardMembership(context.prisma, {
    authority: { sourceActor: actor, teamId: source.teamId },
  })
  if (!await membership.isTeamMember(userId, source.teamId)
    || !await canReadDashboardSourceBasis(
      { prisma: context.prisma, actor: original, membership }, material.accessBasis,
    )) {
    throw unavailable()
  }
}

export const prepareStaticSourceAuthority = async (context: DashboardContext,
  source: DashboardDataSource, material: Material): Promise<PreparedStaticSourceAuthority> => {
  const parsed = AuthorizedActionContextSchema.safeParse(material.authorizerOrigin)
  if (!parsed.success) throw unavailable()
  const organization = await context.prisma.organization.findUnique({ where: { id: source.organizationId },
    select: { externalOrgId: true } })
  const prepared = context.actor.sourceActor
    ? await prepareSavedActorHumanAuthority(context.actor.sourceActor, parsed.data) : null
  if (prepared?.decision.status === 'unavailable') throw new DashboardServiceError(503,
    'SOURCE_AUTHORITY_UNAVAILABLE', 'Source access is temporarily unavailable.')
  const actor = prepared?.actorContext ?? (organization?.externalOrgId === null ? parsed.data : undefined)
  if (!actor) throw unavailable()
  await assertOriginal(context, source, material, actor)
  return Object.freeze({
    [originalBinding]: Object.freeze({ actor, sourceId: source.id, digest: digest(source, material) }),
  })
}

/** Consumes the process-local receipt against the same material, source scope and current product access. */
export const consumeStaticSourceAuthority = async (context: DashboardContext,
  sourceId: string, prepared: PreparedStaticSourceAuthority) => {
  const binding = prepared?.[originalBinding]
  if (!binding || binding.sourceId !== sourceId) throw unavailable()
  await context.prisma.$queryRaw`SELECT id FROM dashboard_data_sources WHERE id = ${sourceId}::uuid FOR UPDATE`
  const source = await context.prisma.dashboardDataSource.findUnique({
    where: { id: sourceId }, include: { material: true },
  })
  if (!source?.material || source.teamId !== context.membership.selectedTeamId
    || source.organizationId !== context.actor.organizationId || digest(source, source.material) !== binding.digest) {
    throw unavailable()
  }
  await assertOriginal(context, source, source.material, binding.actor)
}
