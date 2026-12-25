import { nativeBrowserContext } from '../../../../lib/native-kelpie'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useCallback, useState } from 'react'

import { useTranslation } from 'react-i18next'
import type { AgentConversationRecord, AgentMention } from '@nessie/schemas'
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

/** What a first message carries: whatever any message can, under its own key. */
type FirstMessage = Pick<ComposerDelivery, 'nativeBrowserClientId' | 'nativeBrowserInstallationId' | 'kelpieDeviceId'> & {
  agentMentions: AgentMention[]
  attachmentIds: string[]
  clientMessageId: string
  content: string
  explicitGoalIntent?: true
}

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
  threadRoute: boolean
}): AgentSessionHomeState | null => {
  const { t } = useTranslation('agentConversations')
  const subject = useAuthSession().me?.auth?.uoaSubject
  const navigate = useOpenRoute()
  const { mutateAsync: startConversation } = useStartAgentConversation()
  const { mutateAsync: sendMessage } = useSendMessageToThread()
  const conversationStart = useSetConversationStart()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [startWithLatestError, setStartWithLatestError] = useState<string | null>(null)
  const { activeChannel, conversationAgent } = input
  const agentId = conversationAgent?.id
  const channelId = activeChannel?.id
  const startFailed = t('panel.startFailed')

  // Opens the conversation, then says the message in it. `opened` hears a
  // conversation this call started before the message is sent, so a retry of
  // the same message goes to it. Resolves with the conversation's address.
  const open = useCallback(async (
    message: FirstMessage,
    known: { threadId?: string; opened?: (threadId: string) => Promise<void> } = {},
  ): Promise<string> => {
    if (!agentId || !channelId) throw new MessageNotSentError(startFailed)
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
  }, [agentId, channelId, sendMessage, startConversation, startFailed])

  const deliver = useCallback(async (attempt: ComposerDelivery) => {
    const { rememberThread, threadId, ...message } = attempt
    const path = await open(message, { opened: rememberThread, ...(threadId ? { threadId } : {}) })
    // The person was typing: the caret is in the conversation's box on arrival.
    return () => void navigate(path, { state: focusComposerState() })
  }, [navigate, open])

  if (input.threadRoute || activeChannel?.type !== 'dm' || !conversationAgent) return null

  return {
    agent: conversationAgent,
    channelId: activeChannel.id,
    holdsConversations: input.holdsConversations,
    busy: asking,
    error,
    onAsk: (question: string) => {
      if (asking) return
      setError(null)
      setAsking(true)
      open({
        ...nativeBrowserContext(subject),
        agentMentions: [], attachmentIds: [], clientMessageId: newChannelConversationMessageId(), content: question,
      })
        .then((path) => void navigate(path))
        .catch((cause: unknown) => setError(cause instanceof MessageNotSentError
          ? cause.message : formErrorMessage(cause, startFailed)))
        .finally(() => setAsking(false))
    },
    deliver,
    draftKey: agentHomeComposerDraftKey(activeChannel.id),
    startWithLatest: {
      checked: activeChannel.startWithLatestConversation === true,
      error: startWithLatestError,
      pending: conversationStart.isPending,
      onChange: (next: boolean) => {
        setStartWithLatestError(null)
        conversationStart.mutate(
          { channelId: activeChannel.id, startWithLatestConversation: next },
          {
            onError: (cause: unknown) => setStartWithLatestError(
              formErrorMessage(cause, t('home.startWithLatestFailed')),
            ),
          },
        )
      },
    },
  }
}
