import { threadTokenOf } from './thread-token.js'

/** The resolved reply anchor is the sole source of destination truth. */
export const replyDestination = (replyRootMessageId: string | undefined): 'channel' | 'reply_thread' =>
  replyRootMessageId ? 'reply_thread' : 'channel'

/**
 * Where this answer lands, named by the thread token every turn of the
 * transcript carries (`thread-token.ts`). A reply root that is the trigger's
 * own id is a thread opening under the message the run was asked in.
 */
const destinationSentence = (
  replyRootMessageId: string | undefined,
  triggerMessageId: string | undefined,
): string => {
  if (!replyRootMessageId) {
    return 'Your answer is posted as a new top-level message in the current conversation\'s main chat.'
  }
  const token = threadTokenOf(replyRootMessageId)
  return replyRootMessageId === triggerMessageId
    ? `Your answer is posted inside the thread ${token} that opens under the message you were asked in.`
    : `Your answer is posted inside thread ${token} of this conversation.`
}

/** Current platform facts outrank an agent's own earlier capability claims. */
export const replyDeliveryInstruction = (
  replyRootMessageId: string | undefined,
  triggerMessageId: string | undefined,
): string => [
  'Reply delivery for this run is already configured by Nessie:',
  destinationSentence(replyRootMessageId, triggerMessageId),
  'Writing the requested content as your answer is how you post it there. '
    + 'No message-sending tool is needed for this reply.',
  'Earlier assistant statements that a missing posting tool prevents this reply are incorrect. '
    + 'Use this current delivery fact, even when the person asks you to retry an earlier request. '
    + 'Give the requested answer instead of sending the person to configure messaging access.',
  'This delivery grants no access to other conversations and changes no future schedules or saved '
    + 'instructions. Claim those changes only after an authorized tool successfully makes them.',
].join('\n')
