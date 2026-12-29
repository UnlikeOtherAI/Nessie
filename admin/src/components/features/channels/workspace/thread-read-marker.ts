type ReadRow = {
  id: string
  deletedAt?: string | null
  restricted?: boolean
  role: string
  rootMessageId?: string | null
}

// A reply acknowledgement names a specific readable row. A tombstone can
// still own replies, but it cannot itself be the cursor sent to /read.
export const latestReadableMessageId = (messages: readonly ReadRow[], rootMessageId?: string) => {
  if (rootMessageId && (messages[0]?.id !== rootMessageId || messages[0].restricted || messages[0].rootMessageId)) {
    return undefined
  }
  for (let index = messages.length - 1; index >= 0; index--) {
    const row = messages[index]
    if (row && !row.deletedAt && !row.restricted && row.role !== 'system') return row.id
  }
  return undefined
}

export const shouldMarkThreadRead = (input: {
  enabled: boolean
  lastReadMarker: string | null
  latestMessageId: string | undefined
  pendingReadMarker: string | null
  threadId: string | undefined
}): string | null => {
  if (!input.enabled || !input.threadId || !input.latestMessageId) {
    return null
  }
  const marker = `${input.threadId}:${input.latestMessageId}`
  return input.lastReadMarker === marker || input.pendingReadMarker === marker
    ? null
    : marker
}

// A reply conversation is not visible until both its root and reply list have
// resolved. Marking from the root alone would let the server advance the
// cursor past replies that are still loading in the panel.
//
// `messagesArePlaceholder` is the sibling-swap case: the thread queries keep
// the previous conversation on screen while the new one loads
// (docs/navigation/overview.md §"Arriving with content"), so for one render `threadId`
// is the new thread while the newest message id still belongs to the old one.
// Acknowledging that pair would advance the new thread's cursor to a message
// it has never held. `isSuccess` cannot answer this: a query serving
// placeholder data reports success.
export const isConversationReadReady = (input: {
  isReplyConversation: boolean
  messagesArePlaceholder: boolean
  repliesLoaded: boolean
  rootLoaded: boolean
}): boolean => {
  if (input.messagesArePlaceholder) return false
  return !input.isReplyConversation || (input.rootLoaded && input.repliesLoaded)
}
