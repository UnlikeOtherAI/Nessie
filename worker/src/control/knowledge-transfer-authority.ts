import { isDeepStrictEqual } from 'node:util'
import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveKnowledgeSpaceTeamId } from '@nessie/db'
import { canReadSpace, canWriteSpace, destinationScopeForSpace, evaluateTransferRefusals, isSpaceInViewerTeam,
  isValidTransferParent, loadSpaceViewer, readNativeKnowledgeSpace, type TransferSpaceScope, type TransferSubtreeNode,
  readableKnowledgePageVersionsWhere, viewerHoldsPageShare } from '@nessie/knowledge'
import { prepareSavedActorAuthority, QueueRetryAfterError, resolveDisclosureViewer, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, isAdminRole, KnowledgeTransferJobPayloadSchema, KNOWLEDGE_TRANSFER_TOPIC,
  LEGACY_KNOWLEDGE_TRANSFER_TOPIC, type KnowledgeTransferJobPayload } from '@nessie/schemas'
import { canModifyProject, checkPolicy, findAccessibleTask } from '@nessie/team-admin'

type Db = Prisma.TransactionClient
type Deps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  jobId?: string
  jobAttempt?: number
}
const refuse = (): never => { throw new Error('This transfer is no longer authorized. Start the transfer again.') }

export const requireTransferReceipt = async (
  db: Db, payload: KnowledgeTransferJobPayload, jobId?: string, attempt?: number,
): Promise<void> => {
  const topic = payload.authority ? KNOWLEDGE_TRANSFER_TOPIC : LEGACY_KNOWLEDGE_TRANSFER_TOPIC
  const [job] = await db.$queryRaw<{ payload: unknown }[]>(Prisma.sql`
    SELECT payload FROM queue_jobs WHERE idempotency_key = ${`kb-transfer:${payload.transferId}`}
      AND status = 'processing' AND topic = ${topic}
      ${jobId ? Prisma.sql`AND id = ${jobId}::uuid` : Prisma.empty}
      ${attempt !== undefined ? Prisma.sql`AND attempt = ${attempt}` : Prisma.empty} FOR SHARE`)
  const saved = KnowledgeTransferJobPayloadSchema.safeParse(job?.payload)
  if (!saved.success || !isDeepStrictEqual(saved.data, KnowledgeTransferJobPayloadSchema.parse(payload))) refuse()
}

/** Resolve remote authority before the batch transaction. Consume it again while the
 * receipt and tree describe the batch that is actually about to change. */
export const admitTransferBatch = async (
  deps: Deps, payload: KnowledgeTransferJobPayload, sourceScope: TransferSpaceScope, targetScope: TransferSpaceScope,
) => {
  const sourceSpaceId = sourceScope.id
  const { organizationId, actor, authority } = payload
  const origin = authority?.origin
  const teamId = origin?.tenant.teamId ?? await resolveKnowledgeSpaceTeamId(deps.prisma, {
    organizationId, spaceId: sourceSpaceId,
  })
  if (!teamId || (authority && authority.sourceSpaceId !== sourceSpaceId)) throw new Error('Transfer source changed')
  if (origin && (origin.tenant.organizationId !== organizationId || origin.actor.actorType !== actor.actorType
    || origin.actor.actorId !== actor.actorId || origin.tenant.teamId !== teamId)) refuse()
  // An old agent receipt did not distinguish a delegated human from an unattended run.
  if (!origin && actor.actorType === 'agent') refuse()
  const userId = actor.actorType === 'user' ? actor.actorId : origin?.actionContext.effectiveUserId ?? null
  const human = userId ? await prepareSavedActorAuthority(deps.prisma, { organizationId, userId, teamId, origin },
    deps.humanAuthorityAdmission, undefined, { fresh: true }) : null

  return async (tx: Db, batch: TransferSubtreeNode[]): Promise<TransferSubtreeNode[]> => {
    const ids = batch.map(node => node.id)
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM knowledge_spaces WHERE id IN (${sourceSpaceId}::uuid, ${targetScope.id}::uuid)
        AND organization_id = ${organizationId}::uuid ORDER BY id FOR SHARE`)
    await requireTransferReceipt(tx, payload, deps.jobId, deps.jobAttempt)
    const marked = await tx.$queryRaw<{ id: string; started_at: string }[]>(Prisma.sql`
      SELECT id, metadata->'transfer'->>'startedAt' AS started_at FROM knowledge_pages
      WHERE organization_id = ${organizationId}::uuid
        AND id IN (${Prisma.join(payload.pageIds.map(id => Prisma.sql`${id}::uuid`))})
        AND metadata->'transfer' @> ${JSON.stringify({ transferId: payload.transferId, operation: payload.operation,
          targetSpaceId: payload.target.spaceId })}::jsonb ORDER BY id FOR NO KEY UPDATE`)
    if (marked.length !== payload.pageIds.length) refuse()
    // A normal version save takes this same page lock. Its disclosure and task
    // bindings cannot change between the batch's checks and the move or copy.
    const selected = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM knowledge_pages WHERE organization_id = ${organizationId}::uuid AND deleted_at IS NULL
        AND space_id = ${sourceSpaceId}::uuid AND id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))})
      ORDER BY id FOR NO KEY UPDATE`)
    if (selected.length !== ids.length) return refuse()
    const decision = await human?.consume(tx, origin)
    if (decision?.status === 'unavailable' || decision?.status === 'expired') {
      throw new QueueRetryAfterError('Current sign-in authority is unavailable. The transfer will retry.', 30_000)
    }
    if (human && decision?.status !== 'allowed') refuse()
    const liveEntitlements = decision?.status === 'allowed' ? decision.entitlements : undefined
    if (actor.actorType === 'agent' && !await tx.agent.findFirst({ where: { id: actor.actorId, organizationId,
      deletedAt: null, OR: [{ teamId }, { systemManaged: true, teamId: null }] }, select: { id: true } })) refuse()
    const viewer = await loadSpaceViewer(tx, organizationId, actor, {
      teamId, effectiveUserId: userId, liveEntitlements,
    })
    const [source, target] = await Promise.all([
      readNativeKnowledgeSpace(tx, organizationId, sourceSpaceId),
      readNativeKnowledgeSpace(tx, organizationId, payload.target.spaceId),
    ])
    if (!source || !target || !isSpaceInViewerTeam(source, viewer) || !canWriteSpace(target, viewer)) return refuse()
    // The scope used for pages, chunk mirrors and ledger events must still match the locked spaces.
    const columns = ['projectId', 'teamId', 'channelId', 'threadId', 'userId', 'visibility',
      'sensitivityTier', 'privateToAgentId', 'ownerAgentId'] as const
    if (columns.some(key => (source[key] ?? null) !== sourceScope[key] || (target[key] ?? null) !== targetScope[key])) {
      return refuse()
    }
    if (!authority) {
      // Old receipts name the destination, but do not record its audience. Only
      // carry one forward while both spaces still predate every original stamp.
      const lastChange = Math.max(Date.parse(source.updatedAt), Date.parse(target.updatedAt))
      if (marked.some(root => !(Date.parse(root.started_at) >= lastChange))) return refuse()
    }
    if (authority && !isDeepStrictEqual(authority.targetAudience, destinationScopeForSpace(targetScope))) {
      return refuse()
    }
    if (payload.target.parentPageId && !await isValidTransferParent(tx, {
      organizationId, spaceId: target.id, parentPageId: payload.target.parentPageId,
    })) return refuse()
    if (payload.operation === 'move' && !canWriteSpace(source, viewer)) refuse()
    const context = AuthorizedActionContextSchema.parse({
      actor: { ...actor, roles: viewer.organizationRole ? [viewer.organizationRole] : [] },
      tenant: { ...origin?.tenant, organizationId, teamId },
      actionContext: { ...origin?.actionContext, requestId: payload.transferId },
    })
    const action = payload.operation === 'move' ? 'edit' : 'create'
    // The original policy channel/project/tool scope is absent on old receipts.
    // Custom scoped rules require a new request with that exact scope.
    if (!origin && await tx.policyRule.count({ where: { organizationId, resourceType: 'knowledge_page', action,
      scope: { in: ['channel', 'project', 'tool', 'agent'] } } })) refuse()
    if (!(await checkPolicy(tx, context, 'knowledge_page', action)).allowed) refuse()
    if (origin?.actionContext.agentCredentialId) {
      const credential = await tx.agentAccessCredential.findFirst({ where: {
        id: origin.actionContext.agentCredentialId, organizationId, userId: userId ?? '', revokedAt: null,
        expiresAt: { gt: new Date() }, OR: [{ teamId }, { teams: { some: { teamId } } }],
      }, select: { tokenVersion: true, user: { select: { tokenVersion: true } } } })
      if (!credential || credential.tokenVersion !== credential.user.tokenVersion) refuse()
    }
    if (payload.target.taskId) {
      if (!userId || payload.operation !== 'copy' || payload.target.parentPageId !== null) return refuse()
      const person = { organizationId, teamId, userId, isOrganizationAdmin: isAdminRole(viewer.organizationRole) }
      const task = await findAccessibleTask(tx, person, payload.target.taskId)
      if (task?.projectId !== target.projectId || !await canModifyProject(tx, person, target.projectId)) {
        refuse()
      }
    }
    const disclosure = payload.operation === 'copy' ? await resolveDisclosureViewer(tx, organizationId, userId, {
      teamId, agentId: actor.actorType === 'agent' ? actor.actorId : undefined, liveEntitlements,
      sourceActor: human?.actorContext,
    }) : null
    const pages = await tx.knowledgePage.findMany({ where: {
      organizationId, spaceId: sourceSpaceId, deletedAt: null, id: { in: ids },
      ...(disclosure ? readableKnowledgePageVersionsWhere(disclosure) : {}),
    }, select: { id: true, status: true, projectId: true, parentPageId: true, title: true, kind: true,
      publishedVersionId: true, taskId: true } })
    if (pages.length !== ids.length) refuse()
    if (payload.operation === 'copy' && !canReadSpace(source, viewer)) {
      for (const page of pages) if (!await viewerHoldsPageShare(tx, {
        organizationId, actorType: actor.actorType, page: { ...page, deletedAt: null }, viewer, minimum: 'view',
      })) refuse()
    }
    const byId = new Map(pages.map(page => [page.id, page]))
    const current = batch.map(node => {
      const page = byId.get(node.id)
      if (!page || page.parentPageId !== node.parentPageId) return refuse()
      return { ...node, ...page }
    })
    const refusal = await evaluateTransferRefusals(tx, { organizationId, nodes: current, transferId: payload.transferId,
      sourceProjectId: sourceScope.projectId, targetSpace: targetScope, parentPageId: payload.target.parentPageId,
      operation: payload.operation })
    if (refusal) throw new Error(refusal.message)
    return current
  }
}
