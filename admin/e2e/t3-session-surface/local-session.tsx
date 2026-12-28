import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import {
  T3SessionSurface,
  type T3LocalMessageItem,
  type T3ProjectedTurnItemRow,
} from '../../src/components/features/dev/T3SessionSurface'
import { prependPage } from '../../src/components/features/dev/t3-local-history'
import '../../src/styles.css'

const THREAD_ID = 'local-fixture-thread'

const INITIAL_ITEMS: T3ProjectedTurnItemRow[] = [
  {
    position: 10,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-u2',
    item: { id: 'item-u2', type: 'user_message', text: 'Plan a Nessie Software Factory', updatedAt: '2026-12-20T18:01:00Z' },
  },
  {
    position: 11,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-reason',
    item: { id: 'item-reason', type: 'reasoning', text: 'Inspecting local T3 session bridge architecture.' },
  },
  {
    position: 12,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-cmd',
    item: {
      id: 'item-cmd',
      type: 'command_execution',
      title: 'Run tests',
      ordinal: 12,
      deferredWork: { cursor: 'work-page', lastOrdinal: 13 },
      input: 'pnpm test --filter @nessie/executor',
      exitCode: 0,
      outputOmitted: true,
    },
  },
  {
    position: 13,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-file',
    item: {
      id: 'item-file',
      type: 'file_change',
      fileName: 'executor/src/t3-local-bridge.ts',
      additions: 42,
      deletions: 3,
      diffStr: '@@ -1,3 +1,5 @@\n+export function createLocalT3BridgeClient() {}',
    },
  },
  {
    position: 14,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-todo',
    item: {
      id: 'item-todo',
      type: 'todo_list',
      steps: [
        { id: 's1', text: 'Stream bounded history', status: 'completed' },
        { id: 's2', text: 'Enable direct session control', status: 'running' },
      ],
    },
  },
  {
    position: 15,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-req',
    item: {
      id: 'item-req',
      type: 'approval_request',
      requestId: 'req-approve-1',
      appName: 'Maxis',
      prompt: 'Allow running git status in workspace?',
      options: [
        { decision: 'accept', label: 'Approve' },
        { decision: 'decline', label: 'Decline' },
      ],
    },
  },
  {
    position: 16,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-a2',
    item: {
      id: 'item-a2',
      type: 'assistant_message',
      text: 'The **local T3 bridge** is active on Maxis and streaming paginated history directly.',
      updatedAt: '2026-12-20T18:02:00Z',
    },
  },
]

const EARLIER_ITEMS: T3ProjectedTurnItemRow[] = [
  {
    position: 1,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-u1',
    item: { id: 'item-u1', type: 'user_message', text: 'Earlier turn before cursor boundary', updatedAt: '2026-12-20T17:40:00Z' },
  },
  {
    position: 2,
    visibility: 'local',
    sourceThreadId: THREAD_ID,
    sourceItemId: 'item-a1',
    item: { id: 'item-a1', type: 'assistant_message', text: 'Loaded earlier paginated reply cleanly.', updatedAt: '2026-12-20T17:41:00Z' },
  },
]

const proof = (first: number, last: number): T3ProjectedTurnItemRow[] =>
  Array.from({ length: last - first + 1 }, (_, offset) => {
    const id = `proof-${first + offset}`
    return {
      position: offset, visibility: 'local', sourceThreadId: THREAD_ID, sourceItemId: id,
      item: { id, type: 'user_message', text: `Print proof ${first + offset}` },
    }
  })

const Fixture = () => {
  const short = location.search === '?short'
  const [timeline, setTimeline] = useState({
    items: short ? proof(6, 6) : [...proof(33, 48), ...INITIAL_ITEMS],
    historyCursor: (short ? '5' : 'first') as string | null,
    hasMoreHistory: true, bridgeReady: true, environmentId: 'fixture',
  })
  const [requests, setRequests] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const { items, hasMoreHistory: hasMore, historyCursor } = timeline
  const [hydrated, setHydrated] = useState<Record<string, Record<string, unknown>>>({})
  const [pendingSteers, setPendingSteers] = useState<T3LocalMessageItem[]>([])
  const [draft, setDraft] = useState('')
  const [activeRunId, setActiveRunId] = useState<string | null>('run-live-1')
  const [queued, setQueued] = useState('')
  const [pendingRequestIds, setPendingRequestIds] = useState<string[]>(['req-approve-1'])

  return (
    <div className="h-screen w-screen overflow-hidden" data-fixture="local-t3-session" data-cursors={requests.join(',')}>
      <T3SessionSurface
        title="Plan a Nessie Software Factory"
        projectTitle="Nessie"
        machineLabel="Maxis"
        threadId={THREAD_ID}
        branch="t3/dev-session-history-view"
        worktreePath="/projects/fixture"
        pullRequestCount={2}
        messages={[]}
        pendingSteers={pendingSteers}
        items={items}
        hydratedItems={hydrated}
        runtimeRequests={pendingRequestIds.map(id => ({ id, kind: 'approval', status: 'pending' }))}
        hasMoreHistory={hasMore}
        historyCursor={historyCursor}
        loadingEarlier={loading}
        historyError={failed ? 'Retry history' : null}
        onLoadEarlier={async () => {
          if (!historyCursor) throw new Error('History exhausted')
          setRequests(previous => [...previous, historyCursor])
          setLoading(true)
          setFailed(false)
          await new Promise(resolve => setTimeout(resolve, 180))
          setLoading(false)
          if (location.search === '?retry' && !requests.length) { setFailed(true); return }
          if (short) {
            const number = Number(historyCursor)
            setTimeline(previous => prependPage(previous, historyCursor, {
              items: proof(number, number), nextCursor: number > 1 ? String(number - 1) : null,
              hasMoreHistory: number > 1,
            }))
            return
          }
          const first = historyCursor === 'first'
          setTimeline(previous => prependPage(previous, historyCursor, {
            items: first ? proof(17, 33) : [...EARLIER_ITEMS, ...proof(1, 17)],
            nextCursor: first ? 'before+2=/' : null, hasMoreHistory: first,
          }))
        }}
        onLoadWork={async anchor => {
          if (anchor.sourceItemId !== 'item-cmd') throw new Error('Unexpected work anchor')
          setTimeline(prev => ({ ...prev, items: prev.items.flatMap(row => row !== anchor ? [row] : [
            { ...row, item: { ...row.item, deferredWork: undefined } },
            { ...row, sourceItemId: 'work-1', item: { id: 'work-1', type: 'system_notice', message: 'Build finished' } },
          ]) }))
        }}
        onLoadItem={async (sourceThreadId, itemId) => {
          setHydrated(prev => ({
            ...prev,
            [`${sourceThreadId}:${itemId}`]: {
              id: itemId,
              type: 'command_execution',
              title: 'Run tests',
              input: 'pnpm test --filter @nessie/executor',
              output: '39 passing (3.2s)\n0 failing',
              exitCode: 0,
              outputOmitted: false,
            },
          }))
        }}
        onRespond={async payload => {
          setPendingRequestIds(prev => prev.filter(id => id !== payload.requestId))
        }}
        activeRunId={activeRunId}
        onInterrupt={() => setActiveRunId(null)}
        bridgeReady
        onInspect={async method => {
          if (method === 'diff') {
            return { diff: 'diff --git a/executor/src/t3-local-bridge.ts b/executor/src/t3-local-bridge.ts\n+bridge ok' }
          }
          return { entries: [{ path: 'executor/src/t3-local-bridge.ts', kind: 'file' }] }
        }}
        providers={[{ provider: 'codex', label: 'Codex', models: ['gpt-6.3-astra'] }]}
        selectedProvider="codex"
        selectedModel="gpt-6.3-astra"
        onSelectProvider={() => {}}
        launchingAgentName={null}
        canSend
        draft={draft}
        onDraftChange={setDraft}
        sending={false}
        onBack={() => {}}
        onQueue={activeRunId ? () => {
          setQueued(draft.trim())
          setDraft('')
        } : undefined}
        onSend={() => {
          const text = draft.trim()
          if (!text) return
          setPendingSteers(prev => [
            ...prev,
            {
              id: `steer-${prev.length}`,
              kind: 'user',
              text,
              at: new Date().toISOString(),
              steered: Boolean(activeRunId),
            },
          ])
          setDraft('')
        }}
      />
      <output hidden data-queued={queued} />
    </div>
  )
}

const noAction = () => {}
await initializeLocalization()
const root = document.querySelector('#root')
if (!root) throw new Error('Missing fixture root')
createRoot(root).render(
  <MemoryRouter initialEntries={[`/dev/t3/exec-maxis/${THREAD_ID}`]}>
    <LocalBackProvider>
      <ShellStateProvider value={{
        openDrawer: noAction,
        onLogout: noAction,
        onCreateAgent: noAction,
        onCreateChannel: noAction,
        onSelectAgent: noAction,
        shellItems: { items: [], handlers: {} },
        rootItemsEnabled: false,
        teamLabel: 'Fixture',
        controls: { team: null, account: null },
      }}>
        <PhoneNavigationProvider>
          <Fixture />
        </PhoneNavigationProvider>
      </ShellStateProvider>
    </LocalBackProvider>
  </MemoryRouter>,
)
