import { canReadSpace } from '@nessie/knowledge'
import type { KnowledgeProvider, SpaceViewer } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { NewsletterError } from '@nessie/team-admin'

/** Naming a folder makes its newsletter pictures eligible for publication. */
export const requireReadableNewsletterFolder = async (
  documents: {
    provider: Pick<KnowledgeProvider, 'getSpace'>
    buildViewer: (actor: AuthorizedActionContext) => Promise<SpaceViewer>
  } | null,
  actor: AuthorizedActionContext,
  spaceId: string,
): Promise<SpaceViewer> => {
  const space = await documents?.provider.getSpace(actor.tenant.organizationId, spaceId)
  if (!documents || !space) throw new NewsletterError('NEWSLETTER_PICTURES_FOLDER_NOT_FOUND', 'Folder not found')
  const viewer = await documents.buildViewer(actor)
  if (!canReadSpace(space, viewer)) throw new NewsletterError('NEWSLETTER_PICTURES_FOLDER_NOT_FOUND', 'Folder not found')
  return viewer
}
