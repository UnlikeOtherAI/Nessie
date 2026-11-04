import { selectedTeamIdOf, writeAuditEntry } from '@nessie/db'
import { isWireframeConversation, WIREFRAME_DESIGNER_SLUG } from '@nessie/team-admin'
import { PERSON_MESSAGE_AUTHORSHIP, WireframeAuthoringContextSchema } from '@nessie/schemas'
import { type KnowledgePageRecord, type KnowledgeProvider } from '@nessie/knowledge'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { resolveEffectiveUserId } from './access.js'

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
    }))) throw new Error('Open this package’s editing conversation before asking for edits.')
  const messageIds = [...new Set([context.run.messageId, ...(context.run.batchMessageIds ?? [])])]
  const messages = await context.prisma.message.findMany({ where: { id: { in: messageIds },
    threadId: context.run.threadId, userId, role: 'user', agentId: null, onBehalfOfUserId: null },
    select: { id: true, metadata: true, attachments: { select: { id: true } } } })
  if (messages.length !== messageIds.length || messages.some(message => {
    const metadata = message.metadata
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || metadata.authorship !== PERSON_MESSAGE_AUTHORSHIP || message.attachments.length > 0) return true
    const intent = WireframeAuthoringContextSchema.safeParse(metadata.wireframeContext)
    return !intent.success || intent.data.pageId !== pageId
  })) throw new Error('This turn does not authorize shared wireframe edits. Send it from the package editor.')
  return { userId, teamId, messageIds }
}

/** The run sink remains intact. Only this package's author-directed output receives this projection. */
export const wireframeAuthoringProvider = async (
  context: BuiltinToolRuntimeContext,
  page: KnowledgePageRecord,
  authoring: NonNullable<Awaited<ReturnType<typeof admitWireframeAuthoring>>>,
): Promise<KnowledgeProvider> => {
  const sink = context.consumedSources
  if (!sink) throw new Error('Wireframe authoring requires retained source provenance.')
  const ownSource = (source: { sourceChannelId: string; sourceAuthorUserId: string | null }) =>
    source.sourceChannelId === context.channel.id && source.sourceAuthorUserId === authoring.userId
  // Unknown/foreign private authors cannot be released by this person's editor send.
  if (sink.privateConversationSources().some(source => !ownSource(source))) {
    throw new Error('This turn contains another private source and cannot publish shared package edits.')
  }
  const inherited = page.latestVersion?.basisScopes ?? []
  const allowed = new Set(inherited.map(scope => `${scope.scopeType}:${scope.scopeId}`))
  allowed.add(`organization:${page.organizationId}`)
  allowed.add(`team:${authoring.teamId}`)
  // A project space is narrower than the selected team. Its scope is retained below.
  const space = await context.prisma.knowledgeSpace.findUnique({ where: { id: page.spaceId },
    select: { projectId: true } })
  if (space?.projectId) allowed.add(`project:${space.projectId}`)
  const basisScopes = sink.list().filter(scope => !(scope.scopeType === 'channel' && scope.scopeId === context.channel.id))
  if (basisScopes.some(scope => !allowed.has(`${scope.scopeType}:${scope.scopeId}`))) {
    throw new Error('This turn contains sources outside this package. Shared edits cannot include those sources.')
  }
  // Record the explicit publication authority separately from audience restrictions.
  // The private run/message lineage is unchanged and remains available to authorized audit readers.
  await writeAuditEntry(context.prisma, {
    action: 'kb.package.authoring_authorized', actorId: authoring.userId, actorType: 'user',
    channelId: context.channel.id, organizationId: page.organizationId, projectId: space?.projectId ?? null,
    teamId: authoring.teamId, requestId: context.actorContext.actionContext.requestId,
    resourceType: 'knowledge_page', resourceId: page.id, outcome: 'success',
    metadata: { runId: context.run.id, messageIds: authoring.messageIds, revision: page.revision },
  })
  return createWorkerKnowledgeProvider({ ...context, consumedSources: {
    ...sink, list: () => basisScopes, privateConversationSources: () => [],
  } })
}
