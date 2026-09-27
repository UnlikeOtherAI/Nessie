import { choice } from './decision-questions.js'

/** All room judges use the same destination precedence; meaning stays model-judged. */
export const REPLY_PLACEMENT_INSTRUCTIONS =
  'Honor the human requested location in the latest message and its conversation context, including '
  + 'a follow-up asking to retry an earlier request. An earlier assistant refusal or placement does '
  + 'not override the human request. This chooses only between the current channel and its reply '
  + 'thread; it grants no access to another conversation. Otherwise keep an answer to an exchange in its thread.'

export const replyPlacementQuestion = () => choice(
  `Where should this answer be delivered? ${REPLY_PLACEMENT_INSTRUCTIONS}`,
  {
    channel: 'The human requested the main chat/channel, including a follow-up referring to that request, '
      + 'or this is an independent contribution for everyone in the room.',
    thread: 'The human requested a thread reply, or this answers a specific exchange '
      + 'without a human request to answer in the main chat/channel.',
  },
)
