import type { StoredConversationMessage } from './conversation-types.js'

export const withMessageNotes = (message: StoredConversationMessage): string => {
  const content = message.role === 'assistant' ? message.compactCardContent ?? message.content : message.content
  const notes = [message.attachmentNote, message.cardNote].filter(
    (note): note is string => Boolean(note),
  )
  if (notes.length === 0) {
    return content
  }
  return content.trim()
    ? `${content}\n${notes.join('\n')}`
    : notes.join('\n')
}
