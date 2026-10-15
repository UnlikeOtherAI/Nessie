import { useState } from 'react'
import { CommsMessageGroup } from '../../src/components/features/comms/CommsMessageGroup'
import { CommsTimeline } from '../../src/components/features/comms/CommsTimeline'
import { useCommsConversation, useCommsEarlierMessages } from '../../src/facades/comms/hooks'
import { useCommsSender } from '../../src/facades/comms/senders'

const CONVERSATION = '83000000-0000-4000-8000-000000000001'
const IDENTITY = '83000000-0000-4000-8000-000000000005'

/** Actual detail/history timeline and the sender feed's shared readOnly renderer. */
export const CommsMessagePeople = () => {
  const detail = useCommsConversation(CONVERSATION)
  const history = useCommsEarlierMessages(CONVERSATION, 'older')
  const sender = useCommsSender(CONVERSATION, IDENTITY)
  const [refreshes, setRefreshes] = useState(0)
  const [pending, setPending] = useState(false)
  const refresh = async () => {
    setPending(true)
    try {
      await Promise.all([detail.refetch(), history.refetch(), sender.refetch()])
      setRefreshes((count) => count + 1)
    } finally { setPending(false) }
  }
  const sources = new Map(sender.data?.pages.flatMap((page) => page.sources).map((source) => [source.id, source]))
  return <div className="mx-auto grid max-w-3xl gap-6">
    <h1>Clients message author evaluation</h1>
    <button disabled={pending} onClick={() => void refresh()}>Refresh admitted authors</button>
    <output aria-label="Completed refreshes">{refreshes}</output>
    <section aria-label="Conversation timeline" className="flex h-[46rem] flex-col rounded-lg border">
      {detail.data ? <CommsTimeline conversation={detail.data.conversation} latestMessages={detail.data.messages}
        nextMessagesCursor={detail.data.nextMessagesCursor} /> : null}
    </section>
    <section aria-label="Sender messages" className="grid gap-3 rounded-lg border p-4">
      {sender.data?.pages.flatMap((page) => page.messages).map((message) => {
        const source = sources.get(message.conversationId)
        return source ? <div data-sender-message-id={message.id} key={message.id}>
          <CommsMessageGroup conversation={source} messages={[message]} onDisposition={() => {}} readOnly />
        </div> : null
      })}
    </section>
    {detail.isError || history.isError || sender.isError ? <p role="alert">Fixture read failed</p> : null}
  </div>
}
