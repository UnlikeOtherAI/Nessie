import { canReadSpace, createNativeKnowledgeProvider } from '@nessie/knowledge'
import {
  listNewsletterPictures,
  readNewsletterPicturesFolder,
  type NewsletterTeamScope,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { recordPageVersionRead, resolveKnowledgeAccessViewers } from './knowledge.js'
import { newsletterRunAccess } from './newsletter-access.js'

/*
 * The team's newsletter pictures as the builder's picker lists them for the
 * person the run acts for (docs/standards/newsletter.md → "Pictures"): the
 * pictures folder's files that person's own listing of its space shows, read
 * with their disclosure viewer, newest first. What was listed entered the
 * run, so each listed picture's versions feed the run's consumed-source sink
 * as `kb_list` feeds them (docs/standards/disclosure-boundaries.md): a picture
 * made from something only some may read carries that basis, and a later
 * newsletter write is refused for it. The folder's own space adds no scope:
 * naming the folder released its pictures to the team's newsletters, which
 * is what lets them be shown to the world (newsletter.md → "Pictures").
 */

export type NewsletterPicturesRead =
  | { kind: 'no_folder' }
  /** The folder is named, but its space is not the person's to read, or nobody is behind the run. */
  | { kind: 'unreadable' }
  | { kind: 'listed'; pictures: Array<{ id: string; name: string }> }

export const readNewsletterPicturesForRun = async (
  context: BuiltinToolRuntimeContext,
  scope: NewsletterTeamScope,
): Promise<NewsletterPicturesRead> => {
  const folder = await readNewsletterPicturesFolder(context.prisma, scope)
  if (!folder) return { kind: 'no_folder' }
  // A follow-up wake reads its campaign; nobody is behind it to place a picture as.
  if (newsletterRunAccess(context.actorContext) !== 'person') return { kind: 'unreadable' }
  const provider = createNativeKnowledgeProvider(context.prisma)
  const space = await provider.getSpace(scope.organizationId, folder.spaceId)
  const { disclosureViewer, viewer } = await resolveKnowledgeAccessViewers(context)
  if (!space || !canReadSpace(space, viewer)) return { kind: 'unreadable' }
  const listed = await provider.listPageSummaries({
    disclosureViewer, organizationId: scope.organizationId, spaceId: folder.spaceId,
  })
  const pictures = await listNewsletterPictures(context.prisma, scope, folder, listed)
  const shown = new Set(pictures.map((picture) => picture.id))
  for (const page of listed) if (shown.has(page.id)) await recordPageVersionRead(context, page)
  return { kind: 'listed', pictures: pictures.map(({ id, name }) => ({ id, name })) }
}

/** The pictures as the model reads them: every id beside its name, or why there are none. */
export const newsletterPicturesText = (read: NewsletterPicturesRead): string => {
  if (read.kind === 'no_folder') return 'None: a person names the team\'s pictures folder in Clients › Newsletter › Settings.'
  if (read.kind === 'unreadable') return 'None you may read: the pictures folder is not readable for the person you act for.'
  return read.pictures.length > 0
    ? read.pictures.map((picture) => `- ${picture.id}: ${JSON.stringify(picture.name)}`).join('\n')
    : 'The pictures folder has none yet; a person adds one in the email builder or in Documents.'
}
