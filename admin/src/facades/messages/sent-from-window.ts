/**
 * The messages this window sent, and the screen each was written on. An agent
 * asked to open a page names the message it answers, so only the window the
 * person wrote from follows it, and only while they are still at that
 * conversation (docs/standards/help-and-navigation.md).
 */
const KEPT = 50
const sent = new Map<string, string>()

export const rememberSentFromWindow = (messageId: string, pathname = window.location.pathname): void => {
  sent.set(messageId, pathname)
  if (sent.size > KEPT) sent.delete(sent.keys().next().value!)
}

/** A first message moves from the new-message screen to its conversation, whose address names the thread. */
export const stillWhereSent = (
  message: { messageId: string; threadId: string }, pathname = window.location.pathname,
): boolean => {
  const from = sent.get(message.messageId)
  return from !== undefined && (from === pathname || pathname.split('/').includes(message.threadId))
}
