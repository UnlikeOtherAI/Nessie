import type { FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { isWireframeConversation } from '@nessie/team-admin'
import { isHtmlFilePage } from '@nessie/knowledge'
import { parseDocumentPackage, type AuthorizedActionContext, type WireframeAuthoringContext } from '@nessie/schemas'
import { sendApiError } from '../lib/api.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'

export const admitWireframeMessageContext = async (
  deps: KnowledgeRouteDeps,
  actor: AuthorizedActionContext,
  threadId: string,
  input: WireframeAuthoringContext,
  reply: FastifyReply,
): Promise<boolean> => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (actor.actor.actorType !== 'user' || !teamId || !(await isWireframeConversation(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    pageId: input.pageId, threadId,
  }))) {
    sendApiError(reply, 403, 'DESIGN_CONVERSATION_UNAVAILABLE', 'Open this document’s editing conversation')
    return false
  }
  if (!(await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'edit'))) return false
  const access = createKnowledgeAccess(deps)
  const page = await access.provider.getPage(actor.tenant.organizationId, input.pageId)
  // The send names the kind it was composed for, and the worker tells the agent which tools apply from it.
  const html = Boolean(page && isHtmlFilePage(page) && page.latestVersion?.attachmentId)
  if (!page || (input.kind === 'html' ? !html : page.kind !== 'package' || !page.latestVersion?.body)) {
    sendApiError(reply, 404, 'DESIGN_DOCUMENT_NOT_FOUND', 'Wireframe or HTML file not found')
    return false
  }
  const viewer = await access.buildViewer(actor)
  if (!(await access.accessPageSpace(actor, page, viewer, 'write', reply))) return false
  const body = page.latestVersion?.body
  if (input.path && !(body && Object.hasOwn(parseDocumentPackage(body).files, input.path))) {
    sendApiError(reply, 409, 'PACKAGE_FILE_CHANGED', 'The selected page changed. Open it again before sending.')
    return false
  }
  return true
}
