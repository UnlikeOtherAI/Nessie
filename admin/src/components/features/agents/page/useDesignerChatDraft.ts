import { draftKey, useDraft } from '../../../../navigation/useDraft'
import type { ChatMessage, DesignerChatDraft } from '../../../../facades/designer/hooks'

const EMPTY_CHAT_DRAFT: DesignerChatDraft = { input: '', messages: [] }

const reviveChatDraft = (value: unknown): DesignerChatDraft | null => {
  if (typeof value !== 'object' || value === null) return null
  const draft = value as Partial<DesignerChatDraft>
  if (typeof draft.input !== 'string' || !Array.isArray(draft.messages)) return null
  const messages = draft.messages.flatMap((message): ChatMessage[] => {
    if (typeof message !== 'object' || message === null) return []
    const candidate = message as Partial<ChatMessage>
    return (candidate.role === 'assistant' || candidate.role === 'user')
      && typeof candidate.content === 'string'
      ? [{ content: candidate.content, role: candidate.role }]
      : []
  })
  return { input: draft.input, messages }
}

export const useDesignerChatDraft = (id: string) => useDraft<DesignerChatDraft>(
  draftKey('agent-designer-chat', id),
  {
    initial: EMPTY_CHAT_DRAFT,
    isEmpty: (value) => value.input.length === 0 && value.messages.length === 0,
    revive: reviveChatDraft,
  },
)
