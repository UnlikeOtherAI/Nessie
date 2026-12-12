import { useEffect, useRef, useState } from 'react'
import { CommsMarkSeenResponseSchema, type CommsConversationDetail, type CommsMessage } from '@nessie/schemas'
import { useApiMutation } from '../shared/api-hooks'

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

export const useMarkCommsSeen = (
  conversation: CommsConversationDetail['conversation'],
  messages: readonly CommsMessage[],
): void => {
  const visible = useDocumentVisible()
  const told = useRef<string | null>(null)
  const seen = useApiMutation({
    mutationFn: async (api, messageId: string) =>
      CommsMarkSeenResponseSchema.parse(
        await api.post(`/api/v1/comms/conversations/${encodeURIComponent(conversation.id)}/seen`, { messageId }),
      ),
    onError: () => undefined,
  })
  const newest = [...messages].reverse().find((message) => message.kind === 'inbound')
  const provider = conversation.streams.find((stream) => stream.id === newest?.streamId)?.provider
  const newestId = newest && conversation.permissions.canReply && provider && TELLS_THE_CUSTOMER.has(provider)
    ? newest.id
    : null
  const tell = seen.mutate
  useEffect(() => {
    if (!newestId || !visible || told.current === newestId) return
    told.current = newestId
    tell(newestId, { onError: () => undefined })
  }, [newestId, tell, visible])
}
