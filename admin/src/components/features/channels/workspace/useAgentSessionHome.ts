import { nativeBrowserContext } from '../../../../lib/native-kelpie'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useCallback, useState } from 'react'

import { useTranslation } from 'react-i18next'
import type { AgentConversationRecord } from '@nessie/schemas'
import { conversationPath } from '../../../../lib/conversation-path'
import { focusComposerState } from '../../../../facades/agents/conversations/conversation-intent'
import { useStartAgentConversation } from '../../../../facades/agents/hooks'
import { useSetConversationStart } from '../../../../facades/channels/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useSendMessageToThread } from '../../../../facades/messages/hooks'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { claimError } from '../../../../lib/claimed-errors'
import { newChannelConversationMessageId } from '../channel-conversation-draft'
import { MessageNotSentError, type ComposerDelivery } from '../composer-delivery'
import { agentHomeComposerDraftKey } from '../composer-draft'
import { useChannelVisit } from '../useChannelVisit'

/** What a first message carries: whatever any message can, under its own key. */
type FirstMessage = Omit<ComposerDelivery, 'threadId' | 'rememberThread'>

export type AgentSessionHomeState = {
  agent: AgentRecord
  channelId: string
  /**
   * Whether the DM holds a conversation yet — listed in a column beside this
   * page, a tab on it, or under the agent in the Channels menu. Until it does
   * there is no latest conversation for its entry to open.
   */
  holdsConversations: boolean
  /** A suggestion's conversation is being opened. */
  busy: boolean
  /** Why a suggestion's conversation was not opened. */
  error: string | null
  /** Sends a suggestion as the first message of a new conversation. */
  onAsk: (question: string) => void
  /**
   * The message box's send (`useChannelComposer` → `deliver`): the same first
   * message, with the conversation opened once the composer has let it go.
   */
  deliver: (attempt: ComposerDelivery) => Promise<() => void>
  /** The home's own unsent first message, kept apart from any thread's draft. */
  draftKey: string | null
  /**
   * The reader's own choice for this DM: whether its sidebar entry opens the
   * latest conversation instead of this home (`useAgentDmEntry`).
   */
  startWithLatest: {
    checked: boolean
    error: string | null
    pending: boolean
    onChange: (checked: boolean) => void
  }
}

/**
 * An agent DM's home — what its bare route shows: a message box whose send
 * starts a conversation, what to ask, and the reader's choice of whether the
 * DM's entry opens here at all or on the latest conversation
 * (`startWithLatestConversation`, docs/standards/reply-threads.md). `null`
 * anywhere else: a conversation route, a room that is not an agent DM.
 *
 * A first message goes through the two doors every other one uses, in order:
 * the bare start, which hands back this person's still-empty conversation
 * rather than stacking a second, and the thread's own message route. So it
 * carries files, mentions and a goal like any message, it names the
 * conversation the same way, and its retry is the same request.
 */
export const useAgentSessionHome = (input: {
  activeChannel: ChannelRecord | null
  conversationAgent: AgentRecord | null
  holdsConversations: boolean
  messagesVisible: boolean
  threadRoute: boolean
}): AgentSessionHomeState | null => {
  const { t } = useTranslation('agentConversations')
  const subject = useAuthSession().me?.auth?.uoaSubject
  const navigate = useOpenRoute()
  const { mutateAsync: startConversation } = useStartAgentConversation()
  const { mutateAsync: sendMessage } = useSendMessageToThread()
  const conversationStart = useSetConversationStart()
  const [asking, setAsking] = useState<symbol | null>(null)
  const [failure, setFailure] = useState<{ visit: symbol; message: string } | null>(null)
  const [preferenceFailure, setPreferenceFailure] = useState<{ visit: symbol; message: string } | null>(null)
  const { activeChannel, conversationAgent } = input
  const agentId = conversationAgent?.id
  const channelId = activeChannel?.id
  const startFailed = t('panel.startFailed')
  const visible = input.messagesVisible && !input.threadRoute && activeChannel?.type === 'dm' && !!agentId
  const visit = useChannelVisit(visible ? JSON.stringify([channelId, agentId]) : null)

  // Opens the conversation, then says the message in it. `opened` hears a
  // conversation this call started before the message is sent, so a retry of
  // the same message goes to it. Resolves with the conversation's address.
  const open = useCallback(async (
    message: FirstMessage,
    known: { threadId?: string; opened?: (threadId: string) => Promise<void> } = {},
  ): Promise<string> => {
    if (!agentId || !channelId || !visible || !visit.isOpen()) throw new MessageNotSentError(startFailed)
    let threadId = known.threadId
    let conversation: AgentConversationRecord | undefined
    if (!threadId) {
      try {
        conversation = (await startConversation({ agentId, channelId })).conversation
        threadId = conversation.id
      } catch (cause) {
        claimError(cause)
        // Nothing was said anywhere, so there is nothing to replay.
        throw new MessageNotSentError(formErrorMessage(cause, startFailed))
      }
      // A suggestion has no composer to cancel its lookup when the reader leaves.
      if (!visit.isOpen()) throw new MessageNotSentError()
      await known.opened?.(threadId)
    }
    try {
      await sendMessage({ ...message, opening: { agentId, ...(conversation ? { conversation } : {}) }, threadId })
    } catch (cause) {
      // Both failures are said beside the box or under the suggestion that
      // was pressed, so the app-wide failure toast leaves them alone.
      claimError(cause)
      throw cause
    }
    return conversationPath({ channel: { id: channelId }, id: threadId })
  }, [agentId, channelId, sendMessage, startConversation, startFailed, visible, visit])

  const deliver = useCallback(async (attempt: ComposerDelivery) => {
    const { rememberThread, threadId, ...message } = attempt
    const path = await open(message, { opened: rememberThread, ...(threadId ? { threadId } : {}) })
    // The person was typing: the caret is in the conversation's box on arrival.
    return () => { if (visit.isOpen()) void navigate(path, { state: focusComposerState() }) }
  }, [navigate, open, visit])

  if (input.threadRoute || activeChannel?.type !== 'dm' || !conversationAgent) return null

  return {
    agent: conversationAgent,
    channelId: activeChannel.id,
    holdsConversations: input.holdsConversations,
    busy: asking === visit.id,
    error: failure?.visit === visit.id ? failure.message : null,
    onAsk: (question: string) => {
      if (asking === visit.id || !visible || !visit.isOpen()) return
      setFailure(null)
      setAsking(visit.id)
      open({
        ...nativeBrowserContext(subject),
        agentMentions: [], attachmentIds: [], clientMessageId: newChannelConversationMessageId(), content: question,
      })
        .then((path) => { if (visit.isOpen()) void navigate(path) })
        .catch((cause: unknown) => {
          if (visit.isOpen()) setFailure({
            visit: visit.id,
            message: cause instanceof MessageNotSentError ? cause.message : formErrorMessage(cause, startFailed),
          })
        })
        .finally(() => { if (visit.isOpen()) setAsking(null) })
    },
    deliver,
    draftKey: agentHomeComposerDraftKey(activeChannel.id),
    startWithLatest: {
      checked: activeChannel.startWithLatestConversation === true,
      error: preferenceFailure?.visit === visit.id ? preferenceFailure.message : null,
      pending: conversationStart.isPending && conversationStart.variables.channelId === channelId,
      onChange: (next: boolean) => {
        setPreferenceFailure(null)
        conversationStart.mutate(
          { channelId: activeChannel.id, startWithLatestConversation: next },
          {
            onError: (cause: unknown) => {
              if (visit.isOpen()) setPreferenceFailure({
                visit: visit.id,
                message: formErrorMessage(cause, t('home.startWithLatestFailed')),
              })
            },
          },
        )
      },
    },
  }
}
