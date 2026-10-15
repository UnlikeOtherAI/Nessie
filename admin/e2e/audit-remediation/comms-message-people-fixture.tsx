import { useState } from 'react'
import { CommsMessageGroup } from '../../src/components/features/comms/CommsMessageGroup'
import { CommsTimeline } from '../../src/components/features/comms/CommsTimeline'
import { useCommsConversation, useCommsEarlierMessages } from '../../src/facades/comms/hooks'
import { useCommsSender } from '../../src/facades/comms/senders'
import { projectCommsHumanDisplay } from '../../src/components/features/comms/message-display'

const CONVERSATION = '83000000-0000-4000-8000-000000000001'
const IDENTITY = '83000000-0000-4000-8000-000000000005'

/** Actual detail/history timeline and the sender feed's shared readOnly renderer. */
export const CommsMessagePeople = () => {
  const detail = useCommsConversation(CONVERSATION)
  const history = useCommsEarlierMessages(CONVERSATION, 'older')
  const sender = useCommsSender(CONVERSATION, IDENTITY)
  const [refreshes, setRefreshes] = useState(0)
  const [currentRefreshes, setCurrentRefreshes] = useState(0)
  const [historyRefreshes, setHistoryRefreshes] = useState(0)
  const [pending, setPending] = useState(false)
  const refresh = async () => {
    setPending(true)
    try {
      await Promise.all([detail.refetch(), history.refetch(), sender.refetch()])
      setRefreshes((count) => count + 1)
    } finally { setPending(false) }
  }
  const refreshCurrent = async () => {
    await Promise.all([detail.refetch(), sender.fetchNextPage()])
    setCurrentRefreshes((count) => count + 1)
  }
  const refreshHistory = async () => {
    await history.refetch()
    setHistoryRefreshes((count) => count + 1)
  }
  const sources = new Map(sender.data?.pages.flatMap((page) => page.sources).map((source) => [source.id, source]))
  const senderMessages = new Map(projectCommsHumanDisplay([...sender.data?.pages ?? []].reverse()
    .flatMap((page) => page.messages)).map((message) => [message.id, message]))
  const orderedSenderMessages = [...senderMessages.values()].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)
    || a.id.localeCompare(b.id))
  const rawSenderHumans = sender.data?.pages.flatMap((page) => page.messages)
    .filter((message) => message.authorKind === 'person') ?? []
  const rawHistoryNames = history.data?.pages.flatMap((page) => page.messages)
    .filter((message) => message.authorKind === 'person' && message.authorLabel !== null).length ?? 0
  return <div className="mx-auto grid max-w-3xl gap-6">
    <h1>Clients message author evaluation</h1>
    <button disabled={pending} onClick={() => void refresh()}>Refresh admitted authors</button>
    <output aria-label="Completed refreshes">{refreshes}</output>
    <button onClick={() => void refreshHistory()}>Refresh older history</button>
    <output aria-label="Completed history refreshes">{historyRefreshes}</output>
    <button onClick={() => void refreshCurrent()}>Read current authors and sender history</button>
    <output aria-label="Completed current reads">{currentRefreshes}</output>
    <output aria-label="Named raw history projections">{rawHistoryNames}</output>
    <output aria-label="Named raw sender projections">{rawSenderHumans.filter((message) => message.authorLabel !== null).length}</output>
    <output aria-label="Null raw sender projections">{rawSenderHumans.filter((message) => message.authorLabel === null).length}</output>
    <section aria-label="Conversation timeline" className="flex h-[46rem] flex-col rounded-lg border">
      {detail.data ? <CommsTimeline conversation={detail.data.conversation} latestMessages={detail.data.messages}
        nextMessagesCursor={detail.data.nextMessagesCursor} /> : null}
    </section>
    <section aria-label="Sender messages" className="grid gap-3 rounded-lg border p-4">
      {orderedSenderMessages.map((message) => {
        const source = sources.get(message.conversationId)
        return source ? <div data-sender-message-id={message.id} key={message.id}>
          <CommsMessageGroup conversation={source} messages={[message]} onDisposition={() => {}} readOnly />
        </div> : null
      })}
    </section>
    {detail.isError || history.isError || sender.isError ? <p role="alert">Fixture read failed</p> : null}
  </div>
}
