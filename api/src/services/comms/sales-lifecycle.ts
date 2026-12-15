import { Prisma } from '@prisma/client'
import {
  DEFAULT_SALES_STAGES, SalesRulesUpdateSchema, SalesStageListSchema,
  type AuthorizedActionContext, type SalesRulesUpdate, type SalesStageCorrection,
} from '@nessie/schemas'
import { isLiveCommsTeamMember, OutboxError, resolveSelectedTeamManagement } from '@nessie/team-admin'
import type { RouteDeps } from '../../routes/types.js'
import { contactStandings } from './contacts/access.js'

type LifecycleDeps = Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver'>
type RulesRow = { version: number; stages: unknown; retired: Record<string, string | null> }

const conflict = (message: string, details?: Record<string, unknown>) =>
  new OutboxError('OUTBOX_REVISION_CONFLICT', message, details)

const loadRules = async (tx: Prisma.TransactionClient, teamId: string, lock: 'read' | 'edit' | 'assign') => {
  const clause = lock === 'edit' ? Prisma.sql`FOR UPDATE` : lock === 'assign' ? Prisma.sql`FOR SHARE` : Prisma.empty
  const [row] = await tx.$queryRaw<RulesRow[]>`
    SELECT sales_rules_version AS version, sales_stages AS stages, sales_retired_stages AS retired
    FROM teams WHERE id = ${teamId}::uuid ${clause}`
  if (!row) throw new OutboxError('OUTBOX_ITEM_NOT_FOUND', 'Team not found')
  return { ...row, stages: SalesStageListSchema.parse(row.stages ?? DEFAULT_SALES_STAGES) }
}

export const salesLifecycleSettings = async (
  deps: LifecycleDeps, actor: AuthorizedActionContext, changes?: SalesRulesUpdate,
) => {
  const access = await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver })
  if (!access.isTeamMember || !await isLiveCommsTeamMember(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId: access.teamId, userId: actor.actor.actorId,
    uoaTeamRoles: actor.actionContext.uoaTeamRoles,
  })) throw new OutboxError('OUTBOX_ITEM_NOT_FOUND', 'Team not found')
  if (!changes) return { ...await loadRules(deps.prisma, access.teamId, 'read'), canManage: access.canManageTeam }
  if (!access.canManageTeam) throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Team administrator access required')

  const { stages, version, replacements = {} } = SalesRulesUpdateSchema.parse(changes)
  return deps.prisma.$transaction(async tx => {
    const previous = await loadRules(tx, access.teamId, 'edit')
    if (previous.version !== version) throw conflict('The lifecycle rules have changed', { version: previous.version })
    const active = new Set(stages.map(stage => stage.key))
    const removed = previous.stages.map(stage => stage.key).filter(key => !active.has(key))
    if (stages.some(({ key }) => Object.hasOwn(previous.retired, key))) {
      throw new OutboxError('OUTBOX_NOT_ANSWERABLE', 'A retired lifecycle stage ID cannot be reused')
    }
    const redirects = new Map(Object.entries(replacements))
    for (const [from, to] of redirects) {
      if (!removed.includes(from) || !active.has(to)) {
        throw new OutboxError('OUTBOX_NOT_ANSWERABLE', 'Choose an active replacement for a stage being retired')
      }
    }
    const retired = { ...previous.retired }
    for (const [key, target] of Object.entries(retired)) {
      if (target && removed.includes(target)) retired[key] = redirects.get(target) ?? null
    }
    for (const key of removed) retired[key] = redirects.get(key) ?? null

    await tx.$executeRaw`UPDATE teams SET sales_rules_version = sales_rules_version + 1,
      sales_stages = ${JSON.stringify(stages)}::jsonb, sales_retired_stages = ${JSON.stringify(retired)}::jsonb
      WHERE id = ${access.teamId}::uuid`
    // Invalidate an open correction form and any claimed judgement. A completed manual
    // correction stays settled. Only already-pending evidence needs the new rules.
    await tx.$executeRaw`UPDATE sales_relationships SET
      stage = COALESCE(${JSON.stringify(replacements)}::jsonb ->> stage, stage),
      evaluated_generation = CASE WHEN evaluated_generation = generation THEN generation + 1 ELSE evaluated_generation END,
      generation = generation + 1,
      evaluate_after = CASE WHEN evaluate_after IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END
      WHERE team_id = ${access.teamId}::uuid`
    const inUse = await tx.salesRelationship.groupBy({
      by: ['stage'],
      where: { teamId: access.teamId, stage: { in: removed.filter(key => !redirects.has(key)) } },
    })
    if (inUse.length) throw new OutboxError('OUTBOX_NOT_ANSWERABLE', 'Choose a replacement for each stage in use',
      { stages: inUse.map(row => row.stage) })
    return { version: version + 1, stages, retired, canManage: true }
  })
}

export const conversationSalesStage = async (
  deps: Pick<LifecycleDeps, 'prisma'>, actor: AuthorizedActionContext, conversationId: string, streamId: string,
  correction?: SalesStageCorrection,
) => {
  const { teamId, organizationId } = actor.tenant
  const userId = actor.actor.actorId
  const missing = () => new OutboxError('OUTBOX_ITEM_NOT_FOUND', 'Conversation or relationship not found')
  if (actor.actor.actorType !== 'user' || !teamId) throw missing()
  try {
    return await deps.prisma.$transaction(async tx => {
      if (!await isLiveCommsTeamMember(tx, {
        organizationId, teamId, userId,
        uoaTeamRoles: actor.actionContext.uoaTeamRoles,
      })) throw missing()
      const rules = await loadRules(tx, teamId, correction ? 'assign' : 'read')
      const link = await tx.commsConversationStream.findFirst({
        where: { conversationId, streamId, conversation: { organizationId,
          streams: { every: { stream: { endpoint: { teamId, organizationId } } } } } },
        select: { stream: { select: { salesRelationship: {
          where: { teamId, team: { salesLifecycleReadyAt: { not: null } } },
          select: { id: true, stage: true, stageConfirmed: true, generation: true },
        } } } },
      })
      const relationship = link?.stream.salesRelationship
      if (!relationship) throw missing()
      const relationshipId = relationship.id
      // A verified relationship may be reached through another stream. Apply
      // contact-edit standing to every linked contact, including a provisional
      // stream that has no identity of its own.
      const managed = { organizationId, teamId, grants: { some: { userId, role: 'manager' as const } } }
      const permitted = await tx.salesRelationship.findFirst({
        where: { id: relationshipId, endpoint: managed,
          sources: { some: {}, every: { endpoint: managed } },
          evidenceEndpoints: { every: { endpoint: managed } },
          streams: { every: { endpoint: managed } } }, select: { id: true },
      })
      const identities = await tx.commsContactIdentity.groupBy({
        by: ['contactId'], where: { streams: { some: { salesRelationshipId: relationshipId } } },
      })
      const standings = await contactStandings(tx, actor, identities.map(identity => identity.contactId))
      if (!permitted || [...standings.values()].some(standing => !standing.canAct)) {
        throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Only a manager of the contact’s channels can change its stage')
      }
      if (!correction) return { stage: relationship.stageConfirmed ? relationship.stage : null,
        generation: relationship.generation, streamId, stages: rules.stages }
      if (!rules.stages.some(stage => stage.key === correction.stage)) throw conflict('The lifecycle stage is no longer available')
      const generation = correction.expectedGeneration + 1
      const result = await tx.salesRelationship.updateMany({
        where: { id: relationshipId, teamId, generation: correction.expectedGeneration },
        data: { stage: correction.stage, stageConfirmed: true, generation, evaluatedGeneration: generation,
          evaluatedRulesVersion: rules.version, evaluateAfter: null },
      })
      if (!result.count) throw conflict('The relationship has changed')
      return { stage: correction.stage, generation, streamId }
    }, { isolationLevel: 'Serializable' })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      throw conflict('The relationship has changed')
    }
    throw error
  }
}
