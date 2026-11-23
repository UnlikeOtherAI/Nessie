import { canReadSpace, canWriteSpace, viewerHoldsPageShare, type KnowledgePageRecord,
  type KnowledgeSpaceRecord } from '@nessie/knowledge'
import type { McpToolContext } from '../tool-context.js'
import { requireScope } from '../scopes.js'

/** Document kinds share the same selected-team, source-disclosure and page-share admission. */
export const openMcpDocument = async (
  context: McpToolContext, pageId: string, mode: 'read' | 'write',
): Promise<{ page: KnowledgePageRecord } | { error: string }> => {
  requireScope(context.scopes, mode === 'read' ? 'documents_read' : 'documents_write')
  const admitted = await admitMcpDocument(context, pageId, mode)
  return 'error' in admitted ? admitted : { page: admitted.page }
}

/** The document authorization after the calling tool checks its scope. */
export const admitMcpDocument = async (
  context: McpToolContext, pageId: string, mode: 'read' | 'write',
): Promise<{ page: KnowledgePageRecord; space: KnowledgeSpaceRecord } | { error: string }> => {
  const decision = await context.checkPolicy(context.prisma, context.actorContext, 'knowledge_page',
    mode === 'read' ? 'read' : 'edit')
  if (!decision.allowed) return { error: `Knowledge base access denied: ${decision.reasonCode}` }
  const access = context.knowledge
  if (!access) return { error: 'The knowledge base is not available on this deployment.' }
  const unavailable = { error: 'Document not found, or not one this account can use.' }
  const organizationId = context.actorContext.tenant.organizationId
  const page = await access.provider.getPage(organizationId, pageId)
  if (!page) return unavailable
  const space = await access.provider.getSpace(organizationId, page.spaceId)
  if (!space) return unavailable
  const viewer = await access.buildViewer(context.actorContext)
  const allowed = mode === 'read' ? canReadSpace(space, viewer) : canWriteSpace(space, viewer)
  if (!allowed && !await viewerHoldsPageShare(context.prisma, {
    organizationId, actorType: context.actorContext.actor.actorType, page, viewer,
    minimum: mode === 'read' ? 'view' : 'edit',
  })) return unavailable
  const readable = (await access.filterReadablePages(viewer, [page]))[0]
  if (!readable || mode === 'write' && readable.publishedReadOnly) return unavailable
  return { page: readable, space }
}
