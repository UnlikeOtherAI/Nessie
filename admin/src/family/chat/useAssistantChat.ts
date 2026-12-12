import { useCallback, useState } from 'react'
import type { ChannelRecord } from '@nessie/schemas'

import { useSendMessageToThread } from '../../facades/messages/hooks'
import { usePersonalAssistant, usePersonalAssistantBootstrap } from '../../facades/personal-assistant/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { familyConversationPath } from '../../navigation/family-paths'

/**
 * The person's own conversation with Nessie (their Personal Assistant), for
 * every family screen that opens it: Home's Ask, the Helpers card's Chat and
 * a photo for the Shopping list. The conversation is the assistant's home;
 * only an assistant read that found none makes one
 * (`POST /api/v1/messaging/personal-assistant/bootstrap`). A message is sent as the
 * person's own, through the route the chat's composer uses
 * (`useSendMessageToThread`), before the chat opens, so it is there when it
 * does.
 */
export const useAssistantChat = () => {
  const assistant = usePersonalAssistant()
  const bootstrap = usePersonalAssistantBootstrap()
  const send = useSendMessageToThread()
  const openRoute = useOpenRoute()
  const [sending, setSending] = useState(false)

  const conversation = useCallback(async (): Promise<ChannelRecord> =>
    assistant.data?.channel ?? (await bootstrap.mutateAsync()).channel, [assistant.data?.channel, bootstrap])

  /** Opens the chat; with a message, sends it first. Rejects when either step fails. */
  const open = useCallback(async (message?: { content: string; attachmentIds?: string[] }) => {
    setSending(true)
    try {
      const channel = await conversation()
      if (message) {
        await send.mutateAsync({
          content: message.content, threadId: channel.defaultThreadId,
          ...(message.attachmentIds ? { attachmentIds: message.attachmentIds } : {}),
        })
      }
      void openRoute(familyConversationPath(channel.id))
    } finally {
      setSending(false)
    }
  }, [conversation, openRoute, send])

  return {
    conversation,
    open,
    pending: sending || bootstrap.isPending,
    // Whether the person already has the conversation is known once the assistant read has answered.
    ready: assistant.isFetched,
  }
}
