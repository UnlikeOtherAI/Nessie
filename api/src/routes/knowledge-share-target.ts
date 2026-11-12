import type { FastifyReply } from 'fastify'
import { isSpaceInViewerTeam, type KnowledgePageRecord, type SpaceViewer } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { sendApiError } from '../lib/api.js'
import { canManageKnowledgeSpaceAccess, type createKnowledgeAccess } from './knowledge-base-access.js'

/** Every share operation admits the selected team and complete metadata boundary before exposing the target. */
export const loadKnowledgeShareTarget = async (
  access: ReturnType<typeof createKnowledgeAccess>,
  actorContext: AuthorizedActionContext,
  pageId: string,
  reply: FastifyReply,
): Promise<{
  page: KnowledgePageRecord
  spaceId: string
  viewer: SpaceViewer
  isOwner: boolean
  mayManage: boolean
} | null> => {
  const { provider, buildViewer, canReadPageVersionsWithViewer } = access
  if (actorContext.actor.actorType !== 'user') {
    sendApiError(reply, 403, 'ACTOR_TYPE_NOT_ALLOWED', 'Only a person can share a document')
    return null
  }
  const { organizationId } = actorContext.tenant
  const page = await provider.getPage(organizationId, pageId)
  if (!page) {
    sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    return null
  }
  const space = await provider.getSpace(organizationId, page.spaceId)
  const viewer = await buildViewer(actorContext)
  if (!space || !isSpaceInViewerTeam(space, viewer)
    || !await canReadPageVersionsWithViewer(page, viewer.disclosureViewer ?? null)) {
    sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    return null
  }
  // Personal documents are the only pages a person may hand to another
  // person. Whose personal documents they are decides who may act, below;
  // that a project's or a shared folder's page is not shareable at all is
  // decided here, and is the same answer for everybody.
  const personal = space !== null
    && space.metadata !== null
    && space.metadata.personal === true
  if (!space || !personal) {
    sendApiError(
      reply,
      403,
      'SHARE_NOT_PERSONAL',
      'Only documents in My Documents can be shared with a person',
    )
    return null
  }
  return {
    page,
    spaceId: space.id,
    viewer,
    isOwner: space.userId === actorContext.actor.actorId,
    // For a personal space this reads exactly "the sharer, or the
    // organisation's owner": the space's creator is the person it belongs to.
    mayManage: canManageKnowledgeSpaceAccess(space, actorContext, viewer),
  }
}
