import type { PrismaClient } from '@prisma/client'
import { formatEmailPictureSource, parseEmailPictureSource } from '@nessie/schemas'
import { resolveEmailBodyMedia } from '@nessie/team-admin/email-media'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { agentEmailMedia } from './email-body-media.js'
import { resolveRunTeamId } from './access.js'

/*
 * The pictures of an email an agent sends its subscribers
 * (docs/standards/agent-email-subscribers.md → "The email"; the email itself is
 * built and drawn by `@nessie/team-admin`'s subscriber content). Pictures are
 * files the run may read, published by the email-media pipeline every other
 * agent email uses and shown from the rendition's public address: a design may
 * draw a picture as a background, which no mail app takes as an inline part.
 */

/**
 * Publish the pictures as the run may read them and return each one's public
 * rendition address, by attachment id. A picture the run cannot read stops the
 * send with the media pipeline's own refusal, before anything is queued.
 */
export const prepareSubscriberEmailPictures = async (
  context: BuiltinToolRuntimeContext, pictureIds: readonly string[],
): Promise<ReadonlyMap<string, string>> => {
  if (!pictureIds.length) return new Map()
  const body = pictureIds.map((attachmentId) =>
    `![picture](${formatEmailPictureSource({ attachmentId, variant: 'plain' })})`).join('\n\n')
  const media = agentEmailMedia(context, 'send')
  await media.prepare(body)
  const resolved = await resolveEmailBodyMedia(context.prisma as PrismaClient, {
    authority: media.mediaAuthority, body, documentLinks: media.documentLinks,
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context),
  })
  const sources = new Map<string, string>()
  for (const [key, picture] of resolved?.pictures ?? []) {
    const source = parseEmailPictureSource(key)
    if (source) sources.set(source.attachmentId, picture.src)
  }
  return sources
}
