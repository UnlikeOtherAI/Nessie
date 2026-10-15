import { useState } from 'react'
import { CommsQueueRow } from '../../src/components/features/comms/CommsQueueRow'
import { CommsAssigneePicker } from '../../src/components/features/comms/CommsAssigneePicker'
import { useCommsConversation, useCommsConversations } from '../../src/facades/comms/hooks'

const CONVERSATION = '81000000-0000-4000-8000-000000000001'

/** Existing list/detail hooks and assignee controls, with HTTP owned by the headless fixture. */
export const CommsAssigneePeople = () => {
  const list = useCommsConversations({ state: 'open' })
  const detail = useCommsConversation(CONVERSATION)
  const [error, setError] = useState('')
  const conversation = detail.data?.conversation
  const row = list.data?.pages[0]?.conversations[0]
  return <div className="mx-auto grid max-w-3xl gap-6">
    <h1>Clients assignee evaluation</h1>
    <button onClick={() => void Promise.all([list.refetch(), detail.refetch()])}>Refresh admitted assignee</button>
    <section aria-label="Inbox row" className="overflow-hidden rounded-lg border border-[color:var(--sep)]">
      {row ? <CommsQueueRow conversation={row} now={Date.now()} queryString="state=open" selected /> : null}
    </section>
    <section aria-label="Reader assignee" className="flex items-center gap-3">
      <span>Customer conversation</span>
      {conversation ? <CommsAssigneePicker conversation={conversation} onError={setError} /> : null}
    </section>
    {error || list.error || detail.error ? <p role="alert">{error || 'Fixture read failed'}</p> : null}
  </div>
}
