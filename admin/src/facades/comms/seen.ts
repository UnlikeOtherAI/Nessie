import { useEffect, useRef, useState } from 'react'
import { CommsMarkSeenResponseSchema, type CommsConversationDetail, type CommsMessage } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

/** The networks that can show a customer their messages were seen. */
const TELLS_THE_CUSTOMER = new Set(['facebook', 'instagram'])

const useDocumentVisible = (): boolean => {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}

/**
 * The open conversation tells the customer their newest message was seen
 * (docs/standards/clients-meta-channels.md, "Receipts") — once per newest
 * message, while this person may reply and the page is in front of them.
 * The server decides whether Meta is told; a refusal stays quiet, because
 * nothing the person did failed, and the next customer message asks again.
 */
export const useMarkCommsSeen = (
  conversation: CommsConversationDetail['conversation'],
  messages: readonly CommsMessage[],
): void => {
  const api = useApiClient()
  const visible = useDocumentVisible()
  const told = useRef<string | null>(null)
  const seen = useMutation({
    mutationFn: async (messageId: string) => CommsMarkSeenResponseSchema.parse(await api.post(
      `/api/v1/comms/conversations/${encodeURIComponent(conversation.id)}/seen`, { messageId },
    )),
    onError: () => undefined,
  })
  // The reader's messages are oldest first.
  const newest = [...messages].reverse().find((message) => message.kind === 'inbound')
  const provider = conversation.streams.find((stream) => stream.id === newest?.streamId)?.provider
  const newestId = newest && conversation.permissions.canReply && provider && TELLS_THE_CUSTOMER.has(provider)
    ? newest.id : null
  const tell = seen.mutate
  useEffect(() => {
    if (!newestId || !visible || told.current === newestId) return
    told.current = newestId
    tell(newestId, { onError: () => undefined })
  }, [newestId, tell, visible])
}
