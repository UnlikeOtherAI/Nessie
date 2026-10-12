import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { ThoughtProcessComposer } from '../../src/components/features/channels/ThoughtProcessComposer'
import { ThoughtProcessDialog } from '../../src/components/features/channels/ThoughtProcessDialog'
import type { AgentIdentity } from '../../src/components/shared/agent-identity'
import type { ThinkingEntry } from '../../src/facades/threads/thinking'
import type { ChannelRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

/**
 * Writing to a working run from its thought process: the real dialog with the
 * real bare composer over the real API client, the runner answering `/api/**`.
 * `window.__thoughtSteeringFixture.streamDone()` ends the run the way the
 * thread stream's `stream.done` would.
 */

const RUN_ID = '70000000-0000-4000-8000-000000000001'
const THREAD_ID = '70000000-0000-4000-8000-000000000002'
const AGENT_ID = '70000000-0000-4000-8000-000000000003'
const CHANNEL_ID = '70000000-0000-4000-8000-000000000004'
const USER_ID = '70000000-0000-4000-8000-000000000022'

const maxis: AgentIdentity = { id: AGENT_ID, name: 'Maxis', role: 'Local model' }

const channel = {
  id: CHANNEL_ID,
  isGroupDm: false,
  label: 'Maxis',
  type: 'dm',
  visibility: 'private',
} as unknown as ChannelRecord

const thinking: ThinkingEntry[] = [
  { content: 'Let me run a command that lists the projects folder contents with relative paths.', id: '1', kind: 'reasoning' },
  { content: 'executor_terminal_run: ls ~/Projects', id: '2', kind: 'tool' },
  { content: 'Now I found the projects folder. There are three:\n- ~/Projects\n- ~/_Project\n- ~/Projects_', id: '3', kind: 'reasoning' },
  { content: 'executor_terminal_run: find ~/Projects* -maxdepth 2 -iname kelpie', id: '4', kind: 'tool' },
]

const client = createApiClient({ baseUrl: '', token: 'thought-steering-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Surface = () => {
  const { token } = useAuthSession()
  const [streaming, setStreaming] = useState(true)
  const [open, setOpen] = useState(true)

  useEffect(() => {
    ;(window as typeof window & { __thoughtSteeringFixture: unknown }).__thoughtSteeringFixture = {
      streamDone: () => setStreaming(false),
    }
  }, [])

  const entry = { agentId: AGENT_ID, content: '', rootMessageId: null, runId: RUN_ID, thinking }
  return (
    <main className="grid min-h-screen content-start gap-2 bg-[color:var(--main)] px-5 py-6 text-[color:var(--tx)]">
      <h1 className="text-lg font-semibold">Maxis</h1>
      <p className="text-sm text-[color:var(--tx2)]">Ondrej: In my projects folder, can you see those projects?</p>
      {open ? (
        <ThoughtProcessDialog
          agent={maxis}
          agentName={maxis.name}
          composer={(
            <ThoughtProcessComposer activeChannel={channel} activeThreadId={THREAD_ID} agentName={maxis.name}
              currentUserId={USER_ID} runId={RUN_ID} onSend={() => undefined} />
          )}
          entry={entry}
          onClose={() => setOpen(false)}
          streaming={streaming}
          threadId={THREAD_ID}
          token={token}
        />
      ) : null}
    </main>
  )
}

await initializeLocalization()
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Thought steering fixture root is missing.')
createRoot(root).render(
  <QueryClientProvider client={queries}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <BrowserRouter>
          <LocalBackProvider>
            <Surface />
          </LocalBackProvider>
        </BrowserRouter>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
