import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  EXECUTOR_KELPIE_MCP_SERVER_NAME,
  type AccountAgentGrants,
  type ExecutorCodingSessionListResponse,
  type ExecutorCodingSessionStatus,
  type ExecutorHostSessionListSchema,
  type ExecutorMachineLeaseRecord,
  type ExecutorComputerRecord,
  type ExecutorRecordResponse,
  type ExecutorSessionSummaryResponse,
  type ExecutorSharingView,
  type OriginatingExecutorWorkspaceReviewRecordResponse,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import type { z } from 'zod'
import type { ExecutorAccessViewWithLocalMcp } from '../../../../facades/executors/local-mcp'
import { sessionReasonWords } from '../../../../lib/status-sentences'
import { EXECUTOR_CODING_AGENT_LABELS } from '../executor-presentation'
import { withOwnerPause, type ComputerAccess, type ComputerPresence } from './computers-home-model'
import type {
  ComputerCondition, ComputerDetail, ComputerHistoryEntry, ComputerLifecycleAction, ComputerSession,
} from './computer-page-model'

type HostSession = z.infer<typeof ExecutorHostSessionListSchema>[number]

/** Everything the API says about one computer that its page draws, as read for this reader. */
export type ComputerSources = {
  access: ExecutorAccessViewWithLocalMcp
  /** Which agents may use it; only its administrators are answered. */
  agentGrants: AccountAgentGrants | null
  /** The coding sessions open on it now; only its administrators are answered. */
  codingSessions: ExecutorCodingSessionListResponse | null
  /** The reader's own reviewed drafts from this computer. */
  drafts: OriginatingExecutorWorkspaceReviewRecordResponse[]
  /** The sessions on it the reader may watch. */
  hostSessions: HostSession[]
  /** Live local-app use on it; only its administrators are answered. */
  leases: ExecutorMachineLeaseRecord[] | null
  /** The names of the AI models it runs itself; null when it has no local model connection. */
  models: string[] | null
  /** A person's name, from the team directory. */
  personName: (userId: string) => string
  record: ExecutorComputerRecord
  sharing: ExecutorSharingView | null
  /** A lease's expiry as the reader's clock says it. */
  until: (expiresAt: string) => string
  viewerUserId: string | null
}

const PRESENCE: Record<ExecutorRecordResponse['status'], [ComputerPresence, ComputerCondition | null]> = {
  draining: ['online', 'finishing'],
  error: ['offline', 'error'],
  offline: ['offline', null],
  online: ['online', null],
  paused: ['paused', null],
  pending_pairing: ['offline', 'unfinished'],
  revoked: ['offline', 'disconnected'],
}

const SESSION_STATUS: Record<ExecutorCodingSessionStatus, ComputerSession['status']> = {
  closed: 'done', failed: 'failed', interrupted: 'done', starting: 'working', unknown: 'unknown',
  waiting_for_input: 'waiting', working: 'working',
}

/**
 * Whether a session is running now. A saved native conversation (`unknown`)
 * is not: its live state cannot be seen, and counting it filled a computer's
 * "running" with days-old Codex history.
 */
export const isSessionRunning = (session: Pick<ComputerSession, 'status'>): boolean =>
  session.status === 'working' || session.status === 'waiting'

const HISTORY_STATE: Record<ExecutorSessionSummaryResponse['status'], ComputerHistoryEntry['state']> = {
  active: 'running', attention: 'attention', detached: 'detached', failed: 'failed', pending: 'starting', stopped: 'stopped',
}

const HISTORY_WORK: Record<ExecutorSessionSummaryResponse['profile'], ComputerHistoryEntry['work']> = {
  coding_session: 'coding', connected_browser: 'browser', workspace_sandbox: 'files',
}

/** Pause or Resume, Disconnect and Remove, as the computer's state allows them; Remove always. */
export const lifecycleFor = (status: ExecutorRecordResponse['status']): ComputerLifecycleAction[] => [
  ...(status === 'paused' ? ['resume' as const] : ['online', 'offline', 'error'].includes(status) ? ['pause' as const] : []),
  ...(['revoked', 'pending_pairing'].includes(status) ? [] : ['revoke' as const]),
  'remove',
]

/** What the computer's owner allowed on it, read from its signed report in force. */
const allowedFor = (access: ExecutorAccessViewWithLocalMcp): ComputerDetail['allowed'] => {
  const active = [...(access.descriptorRevisions ?? [])]
    .sort((left, right) => right.revision - left.revision)
    .find((revision) => revision.reviewStatus === 'active')
  if (!active) return { apps: [], folders: [], programs: [] }
  const offers = (prefix: string) => active.operationKeys.some((key) => key.startsWith(prefix))
  const servers = offers('mcp.') ? (active.mcpServers ?? [])
    .filter((name) => name !== EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
    .map((name) => (name === EXECUTOR_KELPIE_MCP_SERVER_NAME ? 'Kelpie' : name)) : []
  const coding = (active.codingSessions?.agents ?? []).map((agent) => EXECUTOR_CODING_AGENT_LABELS[agent])
  return {
    apps: [...coding, ...servers],
    folders: offers('file.') ? [...(active.workspaceFolders ?? [])] : [],
    programs: active.operationKeys.includes('command.run') ? [...(active.commandAllowlist ?? [])] : [],
  }
}

const accessFor = (sources: ComputerSources, owner: string): ComputerAccess | null => {
  if (sources.record.pairedByViewer) return { kind: 'yours' }
  const { sharing, viewerUserId } = sources
  if (!sharing) return null
  if (sharing.people.some((person) => person.userId === viewerUserId)) return { by: owner, kind: 'person' }
  if (sharing.everyone) return { kind: 'team' }
  const project = sharing.projects[0]
  return project ? { kind: 'project', name: project.name } : null
}

type TicketWork = NonNullable<ExecutorCodingSessionListResponse['sessions'][number]['ticketWork']>

const ticketOf = (work: TicketWork): ComputerSession['ticket'] => ({
  author: work.authorName,
  href: work.ticket ? `/projects/${work.ticket.projectId}/board?task=${encodeURIComponent(work.ticket.taskId)}` : null,
  title: work.ticket?.title ?? null,
})

/**
 * Whether the computer has said which coding sessions are open: its coding
 * bridge answered without being asked for them. Unasked says nothing about
 * what is open, so the page must not read it as "nothing is running".
 */
export const codingSessionsUnchecked = (access: ExecutorAccessViewWithLocalMcp): boolean => {
  const bridge = access.localMcp?.find((status) => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  return Boolean(bridge && !bridge.codingSessions)
}

const sessionsFor = (sources: ComputerSources): ComputerSession[] => {
  const openable = new Set(sources.hostSessions.map((session) => session.sessionId))
  const owner = sources.codingSessions?.canClose ?? false
  const reported = (sources.codingSessions?.sessions ?? []).map((session): ComputerSession => ({
    agent: session.ownerAgentName,
    // A session found already open on the machine was not started through Nessie, so Nessie does not close it.
    canClose: owner && session.origin !== 'external' && session.status !== 'closed' && session.status !== 'failed',
    // Every session acts as the person who connected the computer, so they may watch each one.
    canOpen: openable.has(session.sessionId) || owner,
    closing: session.closing,
    existing: session.origin === 'external',
    id: session.sessionId,
    program: EXECUTOR_CODING_AGENT_LABELS[session.agent],
    reason: session.reason ? sessionReasonWords(session.reason) : null,
    status: SESSION_STATUS[session.status],
    ticket: session.ticketWork ? ticketOf(session.ticketWork) : null,
    title: session.title,
    updatedAt: session.updatedAt,
  }))
  const known = new Set(reported.map((session) => session.id))
  const unreported = sources.hostSessions.filter((session) => !known.has(session.sessionId))
  const watchable = unreported.map((session): ComputerSession => {
    const status = SESSION_STATUS[session.status]
    return {
      agent: null, canClose: false, canOpen: true, closing: false, existing: session.origin === 'external',
      id: session.sessionId, program: EXECUTOR_CODING_AGENT_LABELS[session.agent],
      reason: session.reason ? sessionReasonWords(session.reason) : null,
      // The machine's own report is the truth about what is open: a session it no longer carries has ended.
      status: sources.codingSessions && status !== 'failed' ? 'done' : status,
      ticket: null, title: session.title, updatedAt: session.updatedAt,
    }
  })
  return [...reported, ...watchable].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

/** One computer's page, from what the API answered this reader. */
export const toComputerDetail = (sources: ComputerSources): ComputerDetail => {
  const { access, record, sharing } = sources
  const canManage = access.canManage
  const [serverPresence, condition] = PRESENCE[record.status]
  const presence = withOwnerPause(serverPresence, record)
  const owner = sharing
    ? sharing.people.find((person) => person.userId === sharing.ownerUserId)?.name
      ?? sources.personName(sharing.ownerUserId)
    : ''
  const sessions = sessionsFor(sources)
  const agentChoices = canManage && sources.agentGrants?.rule === 'listed'
    ? sources.agentGrants.agents.map((agent) => ({
      allowed: agent.allowed === true, id: agent.agentId, name: agent.name, role: agent.role,
      pausesWork: (access.privateAssignments ?? []).some((assignment) => assignment.principalKind === 'agent'
        && assignment.agentId === agent.agentId && assignment.manageDevWork),
    }))
    : null
  return {
    access: accessFor(sources, owner),
    agentChoices,
    agents: (agentChoices ?? []).filter((agent) => agent.allowed).map((agent) => agent.name),
    allowed: canManage ? allowedFor(access) : null,
    canCloseSessions: canManage && sources.codingSessions ? sources.codingSessions.canClose : null,
    canManage,
    condition,
    conditionDetail: condition && record.statusDetail ? record.statusDetail : null,
    drafts: sources.drafts.map((draft) => ({
      files: draft.changes.length, id: draft.commandId, reviewedAt: draft.acknowledgedAt,
    })),
    history: canManage ? (access.sessions ?? []).map((session) => ({
      at: session.createdAt, channelId: session.originChannelId ?? null, id: session.id,
      state: HISTORY_STATE[session.status], work: HISTORY_WORK[session.profile],
    })) : null,
    id: record.id,
    inUse: canManage && sources.leases ? sources.leases.map((lease) => ({
      agent: lease.agent.name,
      conversation: lease.conversation
        ? { href: `/channels/${lease.conversation.channelId}`, label: lease.conversation.label } : null,
      id: lease.id,
      person: sources.personName(lease.holderUserId),
      until: sources.until(lease.expiresAt),
    })) : null,
    ...(record.lastSeenAt ? { lastSeenAt: record.lastSeenAt } : {}),
    lifecycle: canManage ? lifecycleFor(record.status) : [],
    models: sources.models,
    name: record.label,
    os: record.platformFacts?.platform.os ?? null,
    presence,
    running: sessions.filter(isSessionRunning).length,
    sessions,
    sessionsUnchecked: canManage && codingSessionsUnchecked(access),
    sharing: canManage && sharing ? {
      candidates: {
        people: sharing.availablePeople
          .filter((person) => !sharing.people.some((entry) => entry.userId === person.userId))
          .map((person) => ({ id: person.userId, name: person.name ?? sources.personName(person.userId) })),
        projects: sharing.availableProjects
          .filter((project) => !sharing.projects.some((entry) => entry.projectId === project.projectId))
          .map((project) => ({ id: project.projectId, name: project.name })),
      },
      everyoneInTeam: sharing.everyone,
      owner,
      people: sharing.people.filter((person) => person.userId !== sharing.ownerUserId)
        .map((person) => ({ id: person.userId,
          name: person.name ?? sources.personName(person.userId), role: person.role })),
      projects: sharing.projects.map((project) => ({ id: project.projectId, name: project.name })),
    } : null,
  }
}

/**
 * Which sentence a failed read gets. An embedded desktop shell is frozen at
 * its build, so a payload it cannot read is refused as `INVALID_RESPONSE` and
 * Retry can never fix it: that one says to update the app; anything else is
 * worth retrying.
 */
export const accessErrorKey = (error: unknown): 'loadFailed' | 'staleBuild' =>
  error instanceof ApiClientError && error.code === 'INVALID_RESPONSE' ? 'staleBuild' : 'loadFailed'
