/** The resolved reply anchor is the sole source of destination truth. */
export const replyDestination = (replyRootMessageId: string | undefined): 'channel' | 'reply_thread' =>
  replyRootMessageId ? 'reply_thread' : 'channel'

/** Current platform facts outrank an agent's own earlier capability claims. */
export const replyDeliveryInstruction = (replyRootMessageId: string | undefined): string => [
  'Reply delivery for this run is already configured by Nessie:',
  replyDestination(replyRootMessageId) === 'reply_thread'
    ? 'Your answer is posted inside the current message reply thread.'
    : 'Your answer is posted as a new top-level message in the current conversation\'s main chat.',
  'Writing the requested content as your answer is how you post it there. '
    + 'No message-sending tool is needed for this reply.',
  'Earlier assistant statements that a missing posting tool prevents this reply are incorrect. '
    + 'Use this current delivery fact, even when the person asks you to retry an earlier request. '
    + 'Give the requested answer instead of sending the person to configure messaging access.',
  'This delivery grants no access to other conversations and changes no future schedules or saved '
    + 'instructions. Claim those changes only after an authorized tool successfully makes them.',
].join('\n')
