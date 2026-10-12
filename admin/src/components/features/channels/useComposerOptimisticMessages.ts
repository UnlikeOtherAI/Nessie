import { useEffect, useState } from 'react'
import type { OptimisticMessage } from './channel-feed'

/** Pending bubbles retire on acknowledgement, never on matching message text. */
export const useComposerOptimisticMessages = (
  channelId: string | undefined,
  threadId: string | undefined,
) => {
  const [optimisticMessages, setOptimisticMessages] = useState<OptimisticMessage[]>([])
  useEffect(() => { setOptimisticMessages([]) }, [channelId, threadId])
  return { optimisticMessages, setOptimisticMessages }
}
