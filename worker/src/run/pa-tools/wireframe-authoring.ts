import { selectedTeamIdOf, writeAuditEntry } from '@nessie/db'
import { isWireframeConversation, WIREFRAME_DESIGNER_SLUG } from '@nessie/team-admin'
import { PERSON_MESSAGE_AUTHORSHIP, WireframeAuthoringContextSchema } from '@nessie/schemas'
import { type KnowledgePageRecord, type KnowledgeProvider } from '@nessie/knowledge'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { resolveEffectiveUserId } from './access.js'
import { knowledgeSpaceReadScope } from './knowledge-basis.js'
import type { BasisScope, ConsumedSourceSink } from '../execute/disclosure-basis.js'

/** A live editor send authorizes its own instructions as shared output, never its private transcript. */
export const admitWireframeAuthoring = async (context: BuiltinToolRuntimeContext, pageId: string) => {
  const agent = await context.prisma.agent.findUnique({ where: { id: context.agentId },
    select: { systemSlug: true, systemManaged: true } })
  if (!agent?.systemManaged || agent.systemSlug !== WIREFRAME_DESIGNER_SLUG) return null
  const userId = resolveEffectiveUserId(context)
  const teamId = selectedTeamIdOf(context.actorContext.tenant)
  if (!userId || !teamId || context.run.interactive !== true || context.run.originatingUserId !== userId
    || !(await isWireframeConversation(context.prisma, {
      organizationId: context.channel.organizationId, teamId, userId, pageId,
      threadId: context.run.threadId, channelId: context.channel.id, agentId: context.agentId,
    }))) throw new Error('Open this document’s editing conversation before asking for edits.')
  const messageIds = [...new Set([context.run.messageId, ...(context.run.batchMessageIds ?? [])])]
  const messages = await context.prisma.message.findMany({ where: { id: { in: messageIds },
    threadId: context.run.threadId, userId, role: 'user', agentId: null, onBehalfOfUserId: null },
    select: { id: true, metadata: true } })
  const attached = await context.prisma.attachment.count({ where: {
    organizationId: context.channel.organizationId, messageId: { in: messageIds },
  } })
  if (attached > 0 || messages.length !== messageIds.length || messages.some(message => {
    const metadata = message.metadata
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || metadata.authorship !== PERSON_MESSAGE_AUTHORSHIP) return true
    const intent = WireframeAuthoringContextSchema.safeParse(metadata.wireframeContext)
    return !intent.success || intent.data.pageId !== pageId
  })) throw new Error('This turn does not authorize shared edits. Send it from the document’s editor.')
  return { userId, teamId, messageIds }
}

export type WireframeAuthoring = NonNullable<Awaited<ReturnType<typeof admitWireframeAuthoring>>>

/** Who may read what this turn writes into the page. Throws when the turn holds a source it may not share there. */
export const authoringOutputBasis = async (
  context: BuiltinToolRuntimeContext,
  page: KnowledgePageRecord,
  authoring: WireframeAuthoring,
) => {
  const sink = context.consumedSources
  if (!sink) throw new Error('Shared authoring requires retained source provenance.')
  const space = await context.prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: page.spaceId },
    select: { id: true, organizationId: true, ownerAgentId: true, projectId: true, teamId: true,
      channelId: true, userId: true, visibility: true } })
  const basisScopes = sharedWireframeOutputBasis(sink, {
    channelId: context.channel.id, userId: authoring.userId,
    preserve: page.latestVersion?.basisScopes ?? [],
    allowed: [...(page.latestVersion?.basisScopes ?? []), knowledgeSpaceReadScope(space),
      { scopeType: 'organization', scopeId: page.organizationId }, { scopeType: 'team', scopeId: authoring.teamId }],
  })
  return { basisScopes, sink, space }
}

/** The run sink remains intact. Only this document's author-directed output receives this projection. */
export const wireframeAuthoringProvider = async (
  context: BuiltinToolRuntimeContext,
  page: KnowledgePageRecord,
  authoring: WireframeAuthoring,
): Promise<KnowledgeProvider> => {
  const { basisScopes, sink, space } = await authoringOutputBasis(context, page, authoring)
  // Record the explicit publication authority separately from audience restrictions.
  // The private run/message lineage is unchanged and remains available to authorized audit readers.
  await writeAuditEntry(context.prisma, {
    action: page.kind === 'package' ? 'kb.package.authoring_authorized' : 'kb.file.authoring_authorized', actorId: authoring.userId, actorType: 'user',
    channelId: context.channel.id, organizationId: page.organizationId, projectId: space.projectId,
    teamId: authoring.teamId, requestId: context.actorContext.actionContext.requestId,
    resourceType: 'knowledge_page', resourceId: page.id, outcome: 'success',
    metadata: { runId: context.run.id, messageIds: authoring.messageIds, revision: page.revision },
  })
  return createWorkerKnowledgeProvider({ ...context, consumedSources: {
    ...sink, list: () => basisScopes, privateConversationSources: () => [],
  } })
}

/** A package save can share the author's own editor instructions, with no other source release. */
export const sharedWireframeOutputBasis = (
  sink: Pick<ConsumedSourceSink, 'list' | 'privateConversationSources'>,
  input: { channelId: string; userId: string; allowed: readonly BasisScope[]; preserve: readonly BasisScope[] },
): BasisScope[] => {
  if (sink.privateConversationSources().some(source => source.sourceChannelId !== input.channelId
    || source.sourceAuthorUserId !== input.userId)) {
    throw new Error('This turn contains another private source and cannot publish shared edits.')
  }
  const allowed = new Set(input.allowed.map(scope => `${scope.scopeType}:${scope.scopeId}`))
  const basis = sink.list().filter(scope => !(scope.scopeType === 'channel' && scope.scopeId === input.channelId))
  if (basis.some(scope => !allowed.has(`${scope.scopeType}:${scope.scopeId}`))) {
    throw new Error('This turn contains sources outside this document. Shared edits cannot include those sources.')
  }
  // Reading this same package does not publish it into a new audience: its
  // page entitlement and retained version provenance already govern that.
  // Preserve every pre-existing source restriction; do not make an edit-share
  // recipient inherit the owner's private-space access scope as a new source.
  return [...input.preserve]
}
