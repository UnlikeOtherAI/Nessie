import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { authorizePublishedPlatformSkillVersion, canReadKnowledgePageVersion, canReadSpace,
  createNativeKnowledgeProvider, loadSpaceViewer } from '@nessie/knowledge'
import { hashJsonValue, partitionByDisclosure, resolveDisclosureViewer, resolveLiveEntitlementDecision,
  resolveRoomSharedMessages, viewerSatisfiesBasis } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type GoalOwner, type PersonalInferenceInputAuthority,
  type PersonalInferencePrincipal, type PersonalInputSourceReceipt } from '@nessie/schemas'
import { loadArchivedGoalRevision } from '@nessie/team-admin'

/** Fresh OpenAI recipient checks use retained references; the encrypted provider request remains unopened. */
export const personalInputSourcesAreAuthorized = async (prisma: PrismaClient, input: {
  proof: PersonalInferenceInputAuthority; principal: PersonalInferencePrincipal
  goalOwner: GoalOwner | null; runId: string; threadId: string; channelId: string
}): Promise<boolean> => {
  const { principal } = input
  const decision = await resolveLiveEntitlementDecision(prisma, { allowStoredIdentity: true,
    organizationId: principal.organizationId, userId: principal.ownerUserId })
  if (decision.status !== 'allowed') return false
  const viewer = await resolveDisclosureViewer(prisma, principal.organizationId, principal.ownerUserId, {
    allowStoredUoaIdentity: true, liveEntitlements: decision.entitlements, teamId: principal.teamId,
  })
  if (viewer.kind === 'denied') return false
  const spaceViewer = await loadSpaceViewer(prisma, principal.organizationId,
    { actorType: 'user', actorId: principal.ownerUserId }, { teamId: principal.teamId,
      liveEntitlements: decision.entitlements })
  const provider = createNativeKnowledgeProvider(prisma)
  const receipts: PersonalInputSourceReceipt[] = [input.proof.consumedReceipt, ...input.proof.contextReceipts,
    ...input.proof.components.flatMap(component => component.sourceReceipts)]
  const seen = new Set<string>()
  for (const receipt of receipts) {
    const fingerprint = hashJsonValue({ basis: receipt.basis, privateSources: receipt.privateSources,
      versions: receipt.versions, sharedScopes: receipt.sharedScopes,
      ...(receipt.goalRevision ? { goalRevision: receipt.goalRevision } : {}) })
    if (receipt.source.hash !== fingerprint || !viewerSatisfiesBasis(receipt.basis, viewer)
      || receipt.privateSources.some(source => source.sourceAuthorUserId !== principal.ownerUserId
        || !receipt.basis.some(scope => scope.scopeType === 'channel' && scope.scopeId === source.sourceChannelId))) {
      return false
    }
    if (seen.has(fingerprint)) continue
    seen.add(fingerprint)
    if (receipt.goalRevision) {
      const goal = receipt.goalRevision
      if (!input.goalOwner || goal.owner.kind !== input.goalOwner.kind || goal.owner.id !== input.goalOwner.id
        || receipt.versions.length || receipt.sharedScopes.length) return false
      const link = decision.entitlements.kind === 'uoa' ? await prisma.productAccountLink.findUnique({
        where: { organizationId_userId_productSlug: { organizationId: principal.organizationId,
          userId: principal.ownerUserId, productSlug: 'nessie' } },
        select: { uoaSub: true, activeOrgId: true, activeTeamId: true, uoaTokenVersion: true, status: true },
      }) : null
      if (decision.entitlements.kind === 'uoa' && (link?.status !== 'linked' || link.uoaSub !== principal.ownerSubject
        || !link.activeOrgId || !link.activeTeamId || link.uoaTokenVersion === null)) return false
      const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: principal.ownerUserId },
        tenant: { organizationId: principal.organizationId, teamId: principal.teamId }, actionContext: {
          effectiveUserId: principal.ownerUserId, threadId: input.threadId, channelId: input.channelId,
          purpose: 'personal_inference.source', requestId: `personal-input:${input.runId}`,
          ...(link ? { uoaIdentity: { subject: link.uoaSub, organizationId: link.activeOrgId,
            teamId: link.activeTeamId, tokenVersion: link.uoaTokenVersion } } : {}),
        } })
      const block = await loadArchivedGoalRevision(prisma, actor, goal.owner, goal.revision, goal.sha256)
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
        const message = await prisma.message.findFirst({ where: { id: source.id, deletedAt: null,
          thread: { channel: { organizationId: principal.organizationId, ...channelInTeamWhere(principal.teamId) } } },
          include: { basisScopes: true, disclosureSources: true } })
        if (!message || hashJsonValue(message.content) !== source.hash
          || message.disclosureSources.some(privateSource => privateSource.sourceAuthorUserId !== principal.ownerUserId)
          || partitionByDisclosure([message], viewer).visible.length !== 1) return false
        if (source.sharedIntoChannelId) {
          if (source.sharedIntoChannelId !== input.channelId || !source.sharedByUserId) return false
          const grants = await resolveRoomSharedMessages(prisma, { channelId: input.channelId,
            organizationId: principal.organizationId, messages: [{ agentId: message.agentId,
              basis: message.basisScopes, disclosureSources: message.disclosureSources, messageId: message.id }] })
          if (grants.get(message.id) !== source.sharedByUserId) return false
        }
        continue
      }
      const row = await prisma.knowledgePageVersion.findUnique({ where: { id: source.id },
        include: { page: true, basisScopes: true, disclosureSources: true } })
      const space = row && await provider.getSpace(principal.organizationId, row.page.spaceId)
      if (!row || !space || row.page.deletedAt || !canReadSpace(space, spaceViewer)
        || String(row.versionNumber) !== source.version
        || (row.sourceContentHash ?? hashJsonValue(row.body)) !== source.hash
        || row.disclosureSources.some(privateSource => privateSource.sourceAuthorUserId !== principal.ownerUserId)
        || !canReadKnowledgePageVersion(row, viewer)) return false
    }
  }
  return true
}
