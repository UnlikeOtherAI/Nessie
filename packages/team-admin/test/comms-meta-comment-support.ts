import type { MetaCommentEvent } from '@nessie/comms-meta'

import { graphId, type MetaChannelFixture } from './comms-meta-support.js'

/*
 * Public comments on the Meta fixture's Page and Instagram account, for the
 * comment suites of this package. Not a test file itself: the package's glob
 * runs `*.test.ts`.
 */

/** Every permission comments need on both providers, beside messaging's. */
export const COMMENT_SCOPES = [
  'pages_messaging', 'instagram_manage_messages',
  'pages_read_user_content', 'pages_manage_engagement', 'instagram_manage_comments',
]

/** The fixture's connection, reconnected with the comment permissions. */
export const allowComments = (fixture: MetaChannelFixture) =>
  fixture.prisma.commsMetaPageConnection.update({
    where: { id: fixture.connectionId }, data: { grantedScopes: COMMENT_SCOPES },
  })

let sequence = 0

/** One comment event as `normalizeMetaCommentWebhook` yields it, on the fixture's Page unless said otherwise. */
export const commentEvent = (
  fixture: Pick<MetaChannelFixture, 'pageId'>,
  event: Partial<MetaCommentEvent> & { commentId: string; postId: string },
): MetaCommentEvent => {
  sequence += 1
  return {
    provider: 'facebook',
    accountId: fixture.pageId,
    verb: 'add',
    parentCommentId: null,
    author: { id: graphId(), name: 'Jana Nováková' },
    text: 'Dobrý den, máte ještě tu knížku skladem? 📚',
    permalink: 'https://www.facebook.com/harbourbooks/posts/5550001',
    occurredAt: new Date(Date.now() - 60_000 + sequence * 10).toISOString(),
    ...event,
  }
}
