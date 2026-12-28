import { useCallback, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import type { MeResponse, UserAlertRecord, UserPreferences } from '@nessie/schemas'

import { AlertsBell } from '../../src/layouts/admin-shell/AlertsBell'
import { NotificationsPage, NotificationsSection } from '../../src/pages/settings/NotificationsPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { FocusModeProvider } from '../../src/providers/FocusModeProvider'

/**
 * What a coding session's owner is told outside Dev: the bell's rows for
 * their sessions (`bell=1`) and the push switch that silences them
 * (`page=notifications`). The same components the shell mounts, over the
 * Dev fixture's sessions and computers; nothing here reaches a server.
 */

const STUDIO = '11111111-0000-4000-8000-000000000001'
const MAXIS = '11111111-0000-4000-8000-000000000002'
const ORG = '22222222-0000-4000-8000-000000000001'
const USER = '33333333-0000-4000-8000-000000000001'
const NOW = Date.now()

/** What the page saved and marked read, for a test to read back. */
export const attention = {
  preferences: [] as UserPreferences[], read: [] as unknown[], refuseNext: false,
  showProfile: undefined as (() => void) | undefined,
}

const preferences: UserPreferences = new URLSearchParams(window.location.search).get('loading') === 'preference'
  ? { pushQuietHours: { start: '19:00', end: '06:00', timezone: 'Europe/Berlin' } }
  : {}
const me = (): MeResponse => ({
  context: { organizationId: ORG, projectId: null, teamId: null },
  memberships: [],
  user: { displayName: 'Ondrej', email: 'owner@example.test', id: USER, preferences: { ...preferences }, roleIds: [] },
} as unknown as MeResponse)

type Reason = NonNullable<UserAlertRecord['executorSession']>['reason']
const row = (
  index: number, executorId: string, sessionId: string, title: string, executorLabel: string,
  reason: Reason, pendingKind: 'approval' | 'question' | 'secret' | null = null, read = false,
): UserAlertRecord => ({
  actorAgentId: null, actorDisplayName: null, actorUserId: null, boardSourceId: null, callId: null, channelId: null,
  channelLabel: null, createdAt: new Date(NOW - index * 7 * 60_000).toISOString(), executorId,
  executorSession: { executorLabel, pendingKind, reason, sessionId, title },
  id: `aaaa000${index}-0000-4000-8000-00000000000${index}`, kind: 'executor_session', knowledgePageId: null,
  messageId: null, metadata: null, projectId: null, readAt: read ? new Date(NOW).toISOString() : null,
  rootMessageId: null, taskId: null, threadId: null, triggerId: null, workflowRunId: null,
})

/** One row per reason a session rings its owner, newest first, as `GET /api/v1/messaging/alerts` answers them. */
const ALERTS: UserAlertRecord[] = [
  row(1, STUDIO, 'cccc0001-0000-4000-8000-000000000001', 'Rename the board column menu', 'Studio Mac', 'waiting',
    'approval'),
  row(2, STUDIO, 'cccc0003-0000-4000-8000-000000000003', 'Tender ingest retry budget', 'Studio Mac', 'waiting',
    'question'),
  row(3, STUDIO, 'cccc0005-0000-4000-8000-000000000005', 'Look at the flaky presence test', 'Studio Mac', 'waiting',
    'secret'),
  row(4, STUDIO, 'cccc0001-0000-4000-8000-000000000001', 'Rename the board column menu', 'Studio Mac',
    'turn_finished', null, true),
  row(5, MAXIS, 'cccc0006-0000-4000-8000-000000000006', 'Upgrade the Prisma client', 'Maxis', 'failed', null, true),
  row(6, STUDIO, 'cccc0007-0000-4000-8000-000000000007', 'Email signature merge fields', 'Studio Mac', 'closed',
    null, true),
]

/** The stubbed answer for an attention read or write, or `undefined` when the address is not one. */
export const answerAttention = (url: string, init?: RequestInit): unknown => {
  const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined
  if (url.startsWith('/api/v1/messaging/alerts/summary')) return { data: {
    assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 },
    unreadCount: ALERTS.filter((alert) => !alert.readAt).length,
  } }
  if (url.startsWith('/api/v1/messaging/alerts/read')) {
    attention.read.push(body)
    return { data: { read: 1, unreadCount: 2 } }
  }
  if (url.startsWith('/api/v1/messaging/alerts')) return { data: ALERTS }
  if (url.startsWith('/api/auth/me/preferences')) {
    attention.preferences.push(body as UserPreferences)
    if (attention.refuseNext) {
      attention.refuseNext = false
      return Response.json({ error: { code: 'BAD_REQUEST', message: 'Preference refused' } }, { status: 400 })
    }
    Object.assign(preferences, body)
    return { data: me() }
  }
  if (url.startsWith('/api/auth/me')) return { data: me() }
  if (url.startsWith('/api/v1/messaging/channels')) return { data: [] }
  return undefined
}

/** The session outlives either form and receives the result even after a page change. */
export const AttentionSession = ({ children }: PropsWithChildren) => {
  const [current, setCurrent] = useState(me)
  const applyMeResponse = useCallback(async (next: MeResponse) => setCurrent(next), [])
  const session = useMemo(() => ({
    admission: {}, applyMeResponse, me: current,
    readCurrentToken: () => null, refreshAccessToken: async () => null, sessionMode: 'cookie',
    sessionState: 'authenticated', switchUoaTeam: async () => undefined, token: null,
  }), [applyMeResponse, current])
  return (
    <AuthSessionContext.Provider value={session as never}>
      <FocusModeProvider>{children}</FocusModeProvider>
    </AuthSessionContext.Provider>
  )
}

export const NotificationVisit = () => {
  const [profile, setProfile] = useState(false)
  useEffect(() => {
    attention.showProfile = () => setProfile(true)
    return () => { attention.showProfile = undefined }
  }, [])
  return profile ? <NotificationsSection /> : <NotificationsPage />
}

/** The bell where the desktop top bar stands it, over the Dev screens. */
export const BellBar = () => (
  <header className="flex justify-end border-b border-[color:var(--sep)] bg-[color:var(--bg)] px-4 py-2">
    <AlertsBell />
  </header>
)
