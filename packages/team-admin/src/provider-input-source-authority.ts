import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { authorizePublishedPlatformSkillVersion, canReadKnowledgePageVersion, canReadSpace,
  readNativeKnowledgeSpace, loadSpaceViewer } from '@nessie/knowledge'
import { hashJsonValue, partitionByDisclosure, resolveDisclosureViewer, resolveLiveEntitlementDecision,
  resolveRoomSharedMessages, viewerSatisfiesBasis, liveEntitlementsMatchReader, type LiveEntitlements } from '@nessie/runtime'
import { type AuthorizedActionContext, type GoalOwner, type PersonalInferenceInputAuthority,
  type PersonalInputSourceReceipt } from '@nessie/schemas'
import type { loadArchivedGoalRevision } from './goal-assignment.js'

/**
 * Source checks shared by explicit recipient lanes; the actual reader proof remains independent of the machine
 * actor.
 */
export const providerInputSourceReceiptsAreAuthorized = async (prisma: PrismaClient | Prisma.TransactionClient, input: {
  proof: Pick<PersonalInferenceInputAuthority, 'consumedReceipt' | 'contextReceipts' | 'components'>
  reader: { organizationId: string; teamId: string; userId: string }
  allowedPrivateAuthorUserIds?: readonly string[]
  goalOwner: GoalOwner | null; runId: string; threadId: string; channelId: string
  loadGoalRevision?: (goal: NonNullable<PersonalInputSourceReceipt['goalRevision']>,
    entitlements: LiveEntitlements) => ReturnType<typeof loadArchivedGoalRevision>
  actorContext?: AuthorizedActionContext; entitlements?: LiveEntitlements
  /** Board delivery retains the exact admitted audience and locks mutable source parents. */
  pinSourceAudience?: boolean
}): Promise<boolean> => {
  const principal = input.reader
  const permittedAuthors = input.allowedPrivateAuthorUserIds ?? [principal.userId]
  const decision = input.entitlements
    ? liveEntitlementsMatchReader(input.entitlements, principal.organizationId, principal.userId, principal.teamId)
      && input.entitlements.kind !== 'denied' ? { status: 'allowed' as const, entitlements: input.entitlements }
      : { status: 'denied' as const }
    : await resolveLiveEntitlementDecision(prisma, { organizationId: principal.organizationId,
      userId: principal.userId,
      uoaIdentity: input.actorContext?.actionContext.uoaIdentity })
  if (decision.status !== 'allowed') return false
  const receipts: PersonalInputSourceReceipt[] = [input.proof.consumedReceipt, ...input.proof.contextReceipts,
    ...input.proof.components.flatMap(component => component.sourceReceipts)]
  const viewer = await resolveDisclosureViewer(prisma, principal.organizationId, principal.userId, {
    liveEntitlements: decision.entitlements, teamId: principal.teamId,
    requiredScopes: receipts.flatMap(receipt => receipt.basis),
  })
  if (viewer.kind === 'denied') return false
  const spaceViewer = await loadSpaceViewer(prisma, principal.organizationId,
    { actorType: 'user', actorId: principal.userId }, { teamId: principal.teamId,
      liveEntitlements: decision.entitlements })
  const seen = new Set<string>()
  for (const receipt of receipts) {
    const fingerprint = hashJsonValue({ basis: receipt.basis, privateSources: receipt.privateSources,
      versions: receipt.versions, sharedScopes: receipt.sharedScopes,
      ...(receipt.goalRevision ? { goalRevision: receipt.goalRevision } : {}) })
    if (receipt.source.hash !== fingerprint || !viewerSatisfiesBasis(receipt.basis, viewer)
      || receipt.privateSources.some(source => (source.sourceAuthorUserId === null
        || !permittedAuthors.includes(source.sourceAuthorUserId))
        || !receipt.basis.some(scope => scope.scopeType === 'channel' && scope.scopeId === source.sourceChannelId))) {
      return false
    }
    if (seen.has(fingerprint)) continue
    seen.add(fingerprint)
    if (receipt.goalRevision) {
      const goal = receipt.goalRevision
      if (!input.goalOwner || !input.loadGoalRevision || goal.owner.kind !== input.goalOwner.kind
        || goal.owner.id !== input.goalOwner.id
        || receipt.versions.length || receipt.sharedScopes.length) return false
      const actor = input.actorContext
      const actorUserId = actor?.actor.actorType === 'user' ? actor.actor.actorId : actor?.actionContext.effectiveUserId
      if (!actor || actorUserId !== principal.userId || actor.tenant.organizationId !== principal.organizationId
        || (actor.tenant.teamId ?? actor.actionContext.teamId) !== principal.teamId) return false
      const block = await input.loadGoalRevision(goal, decision.entitlements)
      if (hashJsonValue(block.sourceLineage) !== hashJsonValue(goal.sourceLineage)
        || hashJsonValue(block.sourceLineage.basis) !== hashJsonValue(receipt.basis)
        || hashJsonValue(block.sourceLineage.privateSources) !== hashJsonValue(receipt.privateSources)) return false
    }
    for (const source of receipt.versions) {
      if (source.kind === 'platform_skill_version') {
        await authorizePublishedPlatformSkillVersion(prisma, source)
        continue
      }
      if (source.kind === 'message') {
        if (input.pinSourceAudience) await prisma.$queryRaw`SELECT id FROM messages WHERE id = ${source.id}::uuid FOR SHARE`
        const message = await prisma.message.findFirst({ where: { id: source.id, deletedAt: null,
          thread: { channel: { organizationId: principal.organizationId,
            ...channelInTeamWhere(principal.teamId, principal.userId) } } },
          include: { basisScopes: true, disclosureSources: true } })
        if (input.pinSourceAudience && message && (message.basisScopes.some(basis => !receipt.basis.some(scope =>
          scope.scopeType === basis.scopeType && scope.scopeId === basis.scopeId))
          || message.disclosureSources.some(source => !receipt.privateSources.some(admitted =>
            admitted.sourceAuthorUserId === source.sourceAuthorUserId && admitted.sourceChannelId
              === source.sourceChannelId)))) return false
        if (!message || hashJsonValue(message.content) !== source.hash
          || message.disclosureSources.some(privateSource => (privateSource.sourceAuthorUserId === null
            || !permittedAuthors.includes(privateSource.sourceAuthorUserId)))
          || partitionByDisclosure([message], viewer).visible.length !== 1) return false
        if (source.sharedIntoChannelId) {
          if (source.sharedIntoChannelId !== input.channelId || !source.sharedByUserId) return false
          const grants = await resolveRoomSharedMessages(prisma, { channelId: input.channelId,
            sourceActor: input.actorContext,
            organizationId: principal.organizationId, messages: [{ agentId: message.agentId,
              basis: message.basisScopes, disclosureSources: message.disclosureSources, messageId: message.id }] })
          if (grants.get(message.id) !== source.sharedByUserId) return false
        }
        continue
      }
      if (input.pinSourceAudience) await prisma.$queryRaw`SELECT p.id FROM knowledge_pages p
        JOIN knowledge_page_versions v ON v.page_id = p.id WHERE v.id = ${source.id}::uuid FOR SHARE OF p`
      const row = await prisma.knowledgePageVersion.findUnique({ where: { id: source.id },
        include: { page: true, basisScopes: true, disclosureSources: true } })
      const space = row && await readNativeKnowledgeSpace(prisma, principal.organizationId, row.page.spaceId)
      if (input.pinSourceAudience && row && (row.basisScopes.some(basis => !receipt.basis.some(scope =>
        scope.scopeType === basis.scopeType && scope.scopeId === basis.scopeId))
        || row.disclosureSources.some(source => !receipt.privateSources.some(admitted =>
          admitted.sourceAuthorUserId === source.sourceAuthorUserId && admitted.sourceChannelId
            === source.sourceChannelId)))) return false
      if (!row || !space || row.page.deletedAt || !canReadSpace(space, spaceViewer)
        || String(row.versionNumber) !== source.version
        || (row.sourceContentHash ?? hashJsonValue(row.body)) !== source.hash
        || row.disclosureSources.some(privateSource => (privateSource.sourceAuthorUserId === null
          || !permittedAuthors.includes(privateSource.sourceAuthorUserId)))
        || !canReadKnowledgePageVersion(row, viewer)) return false
    }
  }
  return true
}
