import { hashJsonValue } from '@deep/agent'
import { resolveLiveEntitlements, resolveRoomSharedMessages, viewerSatisfiesBasis, partitionByDisclosure } from '@nessie/runtime'
import { canReadKnowledgePageVersion, canReadSpace, createNativeKnowledgeProvider, loadSpaceViewer } from '@nessie/knowledge'
import { BasisScopeSchema, PrivateConversationSourceSchema } from './disclosure-basis.js'
import { resolveDisclosureViewer } from './disclosure-viewer.js'
import type { ContextSourceReceipt } from './context-state-store.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'

export const currentContextSourceReceipt = (context: RunContext): ContextSourceReceipt => {
  const basis = context.consumedSources.list()
  const privateSources = context.consumedSources.privateConversationSources()
  const versions = context.consumedSources.admittedVersions?.() ?? []
  const sharedScopes = context.consumedSources.roomSharedScopes().map(row => row.scope)
  const hash = hashJsonValue({ basis, privateSources, versions, sharedScopes })
  return { source: { id: `run-source:${context.run.id}:${hash}`, version: '1', hash }, basis, privateSources,
    versions, sharedScopes }
}

/** Re-resolve current UOA/team reach for each provider boundary; a saved source is no grant. */
export const authorizeContextSources = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  receipts: readonly ContextSourceReceipt[],
): Promise<void> => {
  const effectiveUserId = payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : undefined)
  const liveEntitlements = effectiveUserId ? await resolveLiveEntitlements(deps.prisma, {
    organizationId: context.channel.organizationId, userId: effectiveUserId,
    uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
  }) : undefined
  const viewer = await resolveDisclosureViewer(deps.prisma, payload, context.channel.organizationId,
    context.channel.owningTeamId ?? context.channel.teamId, liveEntitlements)
  if (viewer.kind === 'denied') throw new Error('Context authority was revoked')
  const spaceViewer = await loadSpaceViewer(deps.prisma, context.channel.organizationId,
    { actorType: 'agent', actorId: context.agent.id }, {
      effectiveUserId,
      liveEntitlements,
      teamId: context.channel.owningTeamId ?? context.channel.teamId,
    })
  const provider = createNativeKnowledgeProvider(deps.prisma)
  for (const receipt of receipts) {
    const basis = BasisScopeSchema.array().parse(receipt.basis)
    const privateSources = PrivateConversationSourceSchema.array().parse(receipt.privateSources)
    const shared = receipt.versions.filter(source => source.sharedIntoChannelId)
    const sharedMessages = shared.length ? await deps.prisma.message.findMany({ where: {
      id: { in: shared.map(source => source.id) }, thread: { channelId: context.channel.id },
    }, include: { basisScopes: true, disclosureSources: true } }) : []
    const grants = shared.length ? await resolveRoomSharedMessages(deps.prisma, {
      channelId: context.channel.id, organizationId: context.channel.organizationId,
      messages: sharedMessages.map(message => ({ agentId: message.agentId, basis: message.basisScopes,
        disclosureSources: message.disclosureSources, messageId: message.id })),
    }) : new Map<string, string>()
    if (shared.some(source => source.sharedIntoChannelId !== context.channel.id
      || grants.get(source.id) !== source.sharedByUserId
      || hashJsonValue(sharedMessages.find(message => message.id === source.id)?.content) !== source.hash)) {
      throw new Error('A retained conversation share was revoked')
    }
    const impliedByShares = new Set(receipt.sharedScopes.map(scope => `${scope.scopeType}:${scope.scopeId}`))
    if (receipt.source.version !== '1'
      || receipt.source.hash !== hashJsonValue({ basis, privateSources, versions: receipt.versions,
        sharedScopes: receipt.sharedScopes })
      || !viewerSatisfiesBasis(basis, viewer, shared.length ? impliedByShares : new Set())
      || privateSources.some(source => source.sourceAuthorUserId === null
        || !basis.some(scope => scope.scopeType === 'channel' && scope.scopeId === source.sourceChannelId))) {
      throw new Error('A retained context source was revoked or cannot be traced')
    }
    for (const source of receipt.versions ?? []) {
      if (source.kind === 'message' && !source.sharedIntoChannelId) {
        const message = await deps.prisma.message.findFirst({ where: { id: source.id, deletedAt: null,
          thread: { channel: { organizationId: context.channel.organizationId } } },
        include: { basisScopes: true, disclosureSources: true } })
        if (!message || hashJsonValue(message.content) !== source.hash
          || partitionByDisclosure([message], viewer).visible.length !== 1) {
          throw new Error('An admitted conversation source was revoked or changed')
        }
        continue
      }
      if (source.kind !== 'knowledge_version') continue
      const row = await deps.prisma.knowledgePageVersion.findUnique({ where: { id: source.id },
        include: { page: true, basisScopes: true, disclosureSources: true } })
      const space = row && await provider.getSpace(context.channel.organizationId, row.page.spaceId)
      if (!row || !space || row.page.deletedAt || !canReadSpace(space, spaceViewer)
        || String(row.versionNumber) !== source.version
        || (row.sourceContentHash ?? hashJsonValue(row.body)) !== source.hash
        || !canReadKnowledgePageVersion(row, viewer)) throw new Error('An admitted document version was revoked')
    }
  }
}
