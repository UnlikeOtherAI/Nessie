import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { EmailTriggerSetupOptionsSchema } from '@nessie/schemas'
import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'

import { AgentTriggerPanel } from '../../src/components/features/agents/AgentTriggerPanel'
import { PageBody } from '../../src/components/shared/PageBody'
import { TriggerDetailPage } from '../../src/pages/TriggerDetailPage'
import { TriggersPage } from '../../src/pages/TriggersPage'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord, AgentTriggerRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { createAdminQueryClient } from '../../src/providers/QueryProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { installTriggerPageSession } from '../agent-triggers/trigger-page'
import { emailTriggerOptions } from '../agent-triggers/email-trigger-options'
import '../../src/styles.css'

/**
 * The agent's Triggers tab over a stubbed transport
 * (docs/standards/done-schedules.md): the real `AgentTriggerPanel`, and with
 * `&host=tab` the real `AgentScheduleTab`, in each state a person meets.
 *
 *   ?scenario=empty         nothing set up
 *   ?scenario=live          live triggers only
 *   ?scenario=mixed         live schedules and a few done one-offs
 *   ?scenario=paged         live schedules and 63 done one-offs
 *   ?scenario=member        member without a direct conversation with this agent
 *   ?scenario=member-empty  member with a direct conversation and no triggers
 *   ?scenario=member-dm     member with live and done schedules in their own DM
 *   ?scenario=member-room   member viewing a shared room
 *   ?scenario=pa-member     the same person on their own Personal Assistant
 *   ?scenario=conversation  an agent conversation's Triggers tab (one thread)
 *   ?scenario=automations   Automations › Schedules and triggers (`&status=done` for its Done filter)
 *   ?scenario=trigger-page  a done one-off's own page (`&made=editor` for one the editor made)
 *   &manual=on|paused|private  the access facts for a manual trigger
 *   &actions=retry          use a live schedule, hold Run now, and refuse the first Pause
 *   &clock=hold             hold the interval change while a second edit queues
 *
 * `&viewer=author` signs in a member instead of an owner. The transport
 * answers both the split reads (`?state=live`, `/triggers/done`) and the whole
 * list the panel read before them, so the same states can be shot on the base
 * revision. Every read is recorded in `window.__agentScheduleFixture`.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'mixed'
const host = params.get('host') ?? 'panel'
const AGENT_ID = '61000000-0000-4000-8000-000000000001'
const PA_ID = '61000000-0000-4000-8000-000000000050'
const CHANNEL_ID = '61000000-0000-4000-8000-000000000002'
const THREAD_ID = '61000000-0000-4000-8000-000000000003'
const OTHER_THREAD_ID = '61000000-0000-4000-8000-000000000004'
const MEMBER = '60000000-0000-4000-8000-000000000620'

const member = ['member', 'member-empty', 'member-dm', 'member-room', 'pa-member'].includes(scenario)
installTriggerPageSession(member ? 'author' : params.get('viewer') ?? 'owner')

const agent = {
  agentKind: 'shared', channelIds: [CHANNEL_ID], id: AGENT_ID, name: 'Ondrej CTO', role: 'Engineering lead',
  status: 'idle', systemManaged: false, visibility: 'team',
} as unknown as AgentRecord
const personalAssistant = {
  agentKind: 'personal_assistant', channelIds: [CHANNEL_ID], id: PA_ID, name: 'Personal Assistant', role: 'Assistant',
  status: 'idle', systemManaged: true, visibility: 'team',
} as unknown as AgentRecord
const onPersonalAssistant = scenario === 'pa-member'
const subject = onPersonalAssistant ? personalAssistant : agent
const manual = scenario === 'trigger-page' ? params.get('manual') : null

const id = (n: number) => `61000000-0000-4000-8000-0000000${String(10_000 + n)}`
const trigger = (n: number, overrides: Partial<AgentTriggerRecord>): AgentTriggerRecord => ({
  agentId: subject.id, config: {}, createdAt: new Date(Date.UTC(2026, 8, 1, 9, n)).toISOString(), enabled: true,
  id: id(n), status: 'active', targetChannelId: CHANNEL_ID, targetThreadId: THREAD_ID, type: 'scheduled',
  updatedAt: new Date(Date.UTC(2026, 9, 31, 2, 38, 4)).toISOString(), ...overrides,
} as AgentTriggerRecord)
const author = onPersonalAssistant || scenario === 'member-dm' ? { createdByUserId: MEMBER } : {}

const LIVE: AgentTriggerRecord[] = [
  trigger(1, { name: 'Morning delivery check', description: 'Summarise overnight tickets and failing builds.',
    config: { ...author, cron: '0 9 * * 1-5', timezone: 'Europe/Prague', prompt: 'Summarise overnight tickets.' },
    lastFiredAt: '2026-11-09T08:00:04.000Z', nextRunAt: '2026-11-11T08:00:00.000Z' }),
  trigger(2, { name: 'Disk space watch', type: 'interval', config: { ...author, interval_minutes: 30 },
    lastFiredAt: '2026-11-10T10:30:02.000Z', nextRunAt: '2026-11-10T11:00:00.000Z' }),
  trigger(3, { name: 'Friday release reminder', status: 'paused', enabled: false,
    config: { ...author, cron: '0 15 * * 5', timezone: 'Europe/Prague' },
    lastFiredAt: '2026-11-06T14:00:03.000Z', nextRunAt: '2026-11-13T14:00:00.000Z' }),
  ...(onPersonalAssistant ? [] : [
    trigger(4, { name: 'Deploy finished', type: 'webhook', description: 'Posts the release notes when CI calls in.',
      lastFiredAt: '2026-11-08T17:12:40.000Z' }),
    trigger(5, { name: 'Run the weekly retro', type: 'manual', visibility: manual === 'private' ? 'private' : 'team',
      ...(manual === 'paused' ? { enabled: false, status: 'paused' as const } : {}) }),
  ]),
]
// Each done one-off, as the door that made it left it: the agent's stays
// stored On, the editor's stored Turned off.
type Outcome = 'completed' | 'failed' | 'cancelled' | null
const LAST_RAN = Date.UTC(2026, 9, 31, 2, 38, 4)
const done = (n: number, name: string, outcome: Outcome, threadId = THREAD_ID) => ({
  lastOutcome: outcome,
  trigger: trigger(100 + n, {
    name, done: true, targetThreadId: threadId,
    config: n % 2 === 0 ? { ...author, mode: 'once', at: '2026-10-31T02:38:00.000Z' } : { ...author, prompt: name },
    status: n % 2 === 0 ? 'active' : 'paused',
    ...(outcome === null ? {} : { lastFiredAt: new Date(LAST_RAN - n * 3_600_000).toISOString() }),
  }),
})
const FEW = [
  done(0, 'Your Guy scheduler acceptance 2026-10-31', 'completed'),
  done(1, 'Remind Jakub about the Kelpie release', 'failed'),
  done(2, 'Check the invoice export finished', 'completed', OTHER_THREAD_ID),
  done(3, 'Post the outage summary', null),
]
const MANY = Array.from({ length: 63 }, (_, index) =>
  done(index, `One-off reminder ${index + 1}`, index % 9 === 4 ? 'failed' : index % 13 === 7 ? 'cancelled' : 'completed'))

const SHOWS_FEW = ['mixed', 'pa-member', 'conversation', 'automations', 'trigger-page']
const liveRows = scenario === 'member-dm' ? LIVE.slice(0, 1)
  : ['empty', 'member', 'member-empty', 'member-room'].includes(scenario) ? [] : LIVE
const doneRows = scenario === 'member-dm' ? FEW.slice(0, 1)
  : SHOWS_FEW.includes(scenario) ? FEW : scenario === 'paged' ? MANY : []
const everyRow = [...liveRows, ...doneRows.map((row) => row.trigger)]
// The done one-off whose page `trigger-page` opens: the agent's own, or the editor's.
const retryActions = params.get('actions') === 'retry'
const OPENED = manual ? LIVE.find(row => row.type === 'manual')!
  : retryActions ? LIVE[1]! : FEW[params.get('made') === 'editor' ? 1 : 0]!.trigger

const activity = liveRows.map((row, index) => ({
  lastFinishedAt: row.lastFiredAt ?? null,
  lastOutcome: row.lastFiredAt ? (index === 1 ? 'failed' : 'completed') : null,
  running: index === 0 && scenario !== 'empty'
    ? [{ deliveryId: id(900), runId: id(901), startedAt: '2026-11-10T10:59:00.000Z', status: 'running' }] : [],
  triggerId: row.id,
}))

let releaseFire: () => void
const fireGate = new Promise<void>((resolve) => { releaseFire = resolve })
let releaseInterval: () => void
const intervalGate = new Promise<void>((resolve) => { releaseInterval = resolve })
const fixture = { location: '' as string, posted: [] as { body: unknown; path: string }[], reads: [] as string[],
  releaseFire: () => releaseFire(), releaseInterval: () => releaseInterval() }
;(window as unknown as { __agentScheduleFixture: typeof fixture }).__agentScheduleFixture = fixture

// The agent page learns whether a member has a DM from the server. All
// three lists share holderForRead. An empty success means access was granted.
const readUrl = (path: string) => {
  fixture.reads.push(path)
  const url = new URL(path, location.origin)
  const triggers = `/api/v1/workflows/agents/${subject.id}/triggers`
  if (scenario === 'member' && [triggers, `${triggers}/activity`, `${triggers}/done`].includes(url.pathname)) {
    throw new ApiClientError('Owner or admin access required', 'FORBIDDEN', 403)
  }
  return url
}

const get = async (path: string) => {
  const url = readUrl(path)
  const route = url.pathname
  if (route === `/api/v1/workflows/agents/${subject.id}/email-trigger-options`) {
    return EmailTriggerSetupOptionsSchema.parse(emailTriggerOptions(onPersonalAssistant, false, false))
  }
  if (route === `/api/v1/workflows/agents/${subject.id}/triggers`) {
    // Before the split read, the panel asked for the whole list at once.
    return url.searchParams.get('state') === 'live' ? liveRows : everyRow
  }
  if (route === `/api/v1/workflows/agents/${subject.id}/triggers/activity`) {
    return url.searchParams.get('state') === 'live' ? activity : [
      ...activity,
      ...doneRows.map((row) => ({ lastFinishedAt: row.trigger.lastFiredAt ?? null, lastOutcome: row.lastOutcome,
        running: [], triggerId: row.trigger.id })),
    ]
  }
  if (/^\/api\/v1\/workflows\/triggers\/[^/]+\/history$/.test(route)) {
    const row = everyRow.find((entry) => route.includes(entry.id))
    return row?.lastFiredAt ? [{
      createdAt: row.lastFiredAt, id: `delivery-${row.id}`, payload: { scheduledFor: row.lastFiredAt },
      source: 'scheduler', status: 'delivered', triggerId: row.id,
    }] : []
  }
  if (route.endsWith('/personal-inference-authorization')) {
    return { canAuthorize: false, canRevoke: false, eligible: false, revision: 0, status: 'not_private',
      usesChatgpt: false }
  }
  if (route === '/api/v1/workflows/triggers') return everyRow
  if (route.startsWith('/api/v1/workflows/triggers/')) return everyRow.find((entry) => route.endsWith(entry.id)) ?? []
  if (route === '/api/v1/agents') return [agent]
  return []
}

const client = {
  delete: async () => ({ ok: true }),
  get: retryActions ? async (path: string) => structuredClone(await get(path)) : get,
  // What `GET /api/v1/workflows/agents/:agentId/triggers/done` answers: a bounded page, newest first, with a total.
  getPage: async (path: string) => {
    const url = readUrl(path)
    // What `GET /api/v1/workflows/triggers?index=1` answers: On, Turned off and Error leave a
    // done one-off out, and Done is a filter of its own.
    if (url.pathname === '/api/v1/workflows/triggers') {
      const status = url.searchParams.get('status') ?? 'all'
      const rows = status === 'all' ? everyRow
        : status === 'done' ? everyRow.filter((row) => row.done)
          : everyRow.filter((row) => !row.done && row.status === status)
      return { data: rows, meta: { hasMore: false, total: rows.length } }
    }
    if (url.pathname !== `/api/v1/workflows/agents/${subject.id}/triggers/done`) {
      const data = await get(path)
      return { data, meta: { hasMore: false } }
    }
    const threadId = url.searchParams.get('threadId')
    const rows = threadId ? doneRows.filter((row) => row.trigger.targetThreadId === threadId) : doneRows
    const limit = Number(url.searchParams.get('limit') ?? 25)
    const offset = Number(url.searchParams.get('cursor')?.split(':').at(-1) ?? 0)
    const start = url.searchParams.get('direction') === 'backward' ? Math.max(0, offset - limit) : offset
    return {
      data: rows.slice(start, start + limit),
      meta: {
        hasMore: start + limit < rows.length,
        nextCursor: start + limit < rows.length ? `fixture:${start + limit}` : null,
        prevCursor: start > 0 ? `fixture:${start}` : null,
        total: rows.length,
      },
    }
  },
  patch: async () => ({ ok: true }),
  post: async (path: string, body: unknown) => {
    fixture.posted.push({ body, path })
    // This preview covers opening and closing the editor. Only the dedicated
    // email-trigger fixture implements setup, consent and the resulting watch.
    if (path === `/api/v1/workflows/agents/${subject.id}/email-trigger`) {
      throw new ApiClientError('Preview only', 'EMAIL_TRIGGER_UNAVAILABLE', 409)
    }
    if (retryActions && path.endsWith('/fire')) await fireGate
    if (retryActions && path.endsWith('/pause')) {
      if (fixture.posted.filter(entry => entry.path === path).length === 1) throw new Error('Pause refused')
      const row = liveRows.find(entry => path.endsWith(`/${entry.id}/pause`))!
      Object.assign(row, { enabled: false, status: 'paused' })
      return row
    }
    // Opening the conversation with the agent answers its channel.
    return { id: CHANNEL_ID, ok: true }
  },
  put: async (path: string, body: unknown) => {
    fixture.posted.push({ body, path })
    if (path === `/api/v1/workflows/triggers/${id(2)}`) {
      const previous = LIVE[1]!
      const patch = body as Partial<AgentTriggerRecord>
      const interval = patch.config?.interval_minutes
      if (typeof interval === 'number' && params.get('clock') === 'hold') await intervalGate
      // On a cadence change the service arms from its clock, unless an explicit start was supplied.
      const now = Date.parse('2026-11-10T10:30:02.789Z')
      const nextRunAt = patch.nextRunAt ?? (typeof interval === 'number'
        ? new Date(now + interval * 60_000).toISOString() : previous.nextRunAt)
      const saved = { ...previous, ...patch, nextRunAt, config: { ...previous.config, ...patch.config },
        updatedAt: new Date(now + fixture.posted.length).toISOString() }
      LIVE[1] = saved
      return saved
    }
    return { ok: true }
  },
} as unknown as ApiClient

/** Where a doorway led, so the runner can read the address a click arrived at. */
const Arrived = ({ label }: { label: string }) => {
  const location = useLocation()
  fixture.location = `${location.pathname}${location.search}`
  return <p className="p-6 text-sm" data-testid="arrived">{label}: {location.pathname}{location.search}</p>
}

const AgentScheduleTab = lazy(async () => ({
  default: (await import('../../src/components/features/agents/AgentScheduleTab')).AgentScheduleTab,
}))

const Scenario = () => {
  // The agent page's own frame: a full-height column whose body scrolls.
  const framed = (body: ReactNode) => <div className="flex h-dvh min-h-0 flex-col">{body}</div>
  if (scenario === 'conversation' || scenario === 'pa-member' || scenario === 'member-room') {
    return <div className="p-5"><AgentTriggerPanel agent={subject} channelId={CHANNEL_ID} threadId={THREAD_ID} /></div>
  }
  return host === 'tab'
    ? framed(<Suspense fallback={null}><AgentScheduleTab agent={subject} /></Suspense>)
    : framed(<PageBody><AgentTriggerPanel agent={subject} /></PageBody>)
}

const shell = (body: ReactNode) => (
  <LocalBackProvider>
    <ToastProvider>
      <div data-ready="true" style={{ background: 'var(--main)', minHeight: '100vh' }}>{body}</div>
    </ToastProvider>
  </LocalBackProvider>
)

const status = params.get('status')
const router = createMemoryRouter([
  {
    // The trigger's real page for `trigger-page`; elsewhere, where a done row led.
    element: shell(scenario === 'trigger-page'
      ? <div className="h-dvh"><TriggerDetailPage /></div>
      : <Arrived label="Trigger page" />),
    path: '/admin/automations/triggers/:triggerId',
  },
  {
    element: shell(scenario === 'automations'
      ? <div className="h-dvh"><TriggersPage /></div>
      : <Arrived label="Automations" />),
    path: '/admin/automations',
  },
  { element: shell(<Arrived label="Conversation" />), path: '/channels/:channelId' },
  { element: shell(<Scenario />), path: '*' },
], {
  initialEntries: [
    scenario === 'trigger-page' ? `/admin/automations/triggers/${OPENED.id}`
      : scenario === 'automations' ? `/admin/automations${status ? `?status=${status}` : ''}`
        : `/admin/agents/${subject.id}?tab=schedule`,
  ],
})

await initializeLocalization()
const queries = createAdminQueryClient()
queries.setDefaultOptions({ queries: { retry: false } })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <AuthSessionProvider>
      <ApiClientProvider client={client}>
        <AgentIdentityProvider>
          <RouterProvider router={router} />
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
