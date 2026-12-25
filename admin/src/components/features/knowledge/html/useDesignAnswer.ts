import { useEffect } from 'react'
import { useThreadMessages } from '../../../../facades/threads/hooks'
import { markdownToPlainText } from '../../projects/kanban/markdown-excerpt'

/**
 * What the designer answered in this conversation, as plain words, or null while
 * the last word is still the person's own. A designer that only thinks for long
 * looks gone from the page, and that is not an answer. Empty words stand for an
 * answer that cannot be read out: a card, or a conversation that did not load.
 */
export const useDesignAnswer = (threadId: string | undefined, working: boolean): string | null => {
  const { data: messages, isError, refetch } = useThreadMessages(threadId)
  // What is known of the conversation may be older than the answer.
  useEffect(() => { if (threadId && !working) void refetch() }, [refetch, threadId, working])
  if (!threadId) return null
  if (isError) return ''
  const last = messages.at(-1)
  return last?.role === 'assistant' ? markdownToPlainText(last.content).trim() : null
}
