import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useCallback } from 'react'
import { useDesignerChatDraft } from './useDesignerChatDraft'
import i18n from '../../../../i18n/i18n'

import { useContinueDesignInChat } from '../../../../facades/designer/agent-designer-identity'
import { useDesignerChat } from '../../../../facades/designer/hooks'
import type { DesignerPageContext } from '../../../../facades/designer/types'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useToasts } from '../../../../providers/ToastProvider'
import { useDesignerAssistantPanel } from '../designer/DesignerAssistantPanelContext'
import { revealDesignerToolCall } from '../designer/reveal-control'
import { ASSISTANT_TOOL_TABS, isAssistantToolToggle, type AgentPageView } from './agent-page-tabs'
import type { AgentConfigForm } from './useAgentConfigForm'

type AgentDesignAssistantInput = {
  /** The agent being edited; absent while creating one. */
  agentId?: string
  form: AgentConfigForm
  /** Told the name of each tool call as it completes, whoever then applies it. */
  onToolCallSeen?: (name: string) => void
  pageContext: DesignerPageContext
  /** Shows the tab, or the surface under Advanced, that holds a control before the assistant changes it. */
  showTab?: (view: AgentPageView) => void
}

// Two frames: the first lets React commit the tab the page just selected, the
// second lets the browser lay it out, so the reveal scrolls a visible control.
const afterTabRenders = (reveal: () => void): void => {
  window.requestAnimationFrame(() => window.requestAnimationFrame(reveal))
}

/**
 * The Design Assistant on the agent page: its conversation, where each change
 * it makes lands, and "Continue in chat".
 *
 * Everything it changes goes through a control a person could use, and the
 * page shows that control first — the tab that holds it, then the control
 * itself. An existing agent's tools are Access's own form with its own
 * Save, so a toggle is handed to that surface (waiting for it to mount if the page
 * is still switching) and never written into this form, whose save leaves tools
 * alone.
 */
export const useAgentDesignAssistant = ({
  agentId,
  form,
  onToolCallSeen,
  pageContext,
  showTab,
}: AgentDesignAssistantInput) => {
  const navigate = useOpenRoute()
  const panel = useDesignerAssistantPanel()

  const onToolCallStart = useCallback((name: string) => {
    const tab = ASSISTANT_TOOL_TABS[name]
    if (tab && showTab) showTab(tab)
    afterTabRenders(() => revealDesignerToolCall(name))
    return false
  }, [showTab])

  const onToolCall = useCallback((name: string, args: Record<string, unknown>) => {
    onToolCallSeen?.(name)
    if (agentId && panel && isAssistantToolToggle(name)) return panel.dispatchToolCall(name, args)
    return false
  }, [agentId, onToolCallSeen, panel])

  const draft = useDesignerChatDraft(agentId ?? 'new')
  const chat = useDesignerChat(form.state, form.assistantActions, form.choosableModels, {
    draft,
    onToolCall,
    onToolCallStart,
    pageContext,
  })

  // The doorway into the full conversation: the draft travels as a briefing
  // the server writes, and the person lands in their own Agent Designer DM.
  const continueInChat = useContinueDesignInChat()
  const { pushToast } = useToasts()
  const handleContinueInChat = useCallback(() => {
    const messages = chat.messages.filter((message) => message.content.trim())
    const handoffMessages = messages.length > 20
      ? [messages[0]!, ...messages.slice(-19)]
      : messages
    continueInChat.mutate(
      {
        ...(agentId ? { editingAgentId: agentId } : {}),
        formState: form.state,
        messages: handoffMessages.map((message) => ({
          ...message,
          content: message.content.slice(0, 8000),
        })),
      },
      {
        onError: (error) => pushToast({
          body: formErrorMessage(error, i18n.t('assistant.continueFailedBody', { ns: 'agentPage' })),
          title: i18n.t('assistant.continueFailedTitle', { ns: 'agentPage' }),
        }),
        onSuccess: (result) => void navigate(`/channels/${result.channelId}`),
      },
    )
  }, [agentId, chat.messages, continueInChat, form.state, navigate, pushToast])

  const { stop } = chat
  const { clear: clearChatDraft } = draft
  /** Ends the page's conversation and forgets it, stored copy included. */
  const clearConversation = useCallback(() => {
    stop()
    clearChatDraft()
  }, [clearChatDraft, stop])

  return {
    chat,
    clearConversation,
    continuingInChat: continueInChat.isPending,
    onContinueInChat: handleContinueInChat,
  }
}
