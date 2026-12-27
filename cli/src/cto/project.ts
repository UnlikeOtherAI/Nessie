import { check, pages, uuid, type Context } from './api.js'

type Channel = { id: string; teamId: string; projectId: string; label: string; defaultThreadId: string
  type: string; scope?: string; viewerIsMember: boolean; viewerCanPost?: boolean; archivedAt?: string }
type Agent = { id: string; name: string; channelIds: string[]; teamId?: string }
type Board = { id: string; name: string; projectId: string; managedSourceId?: string }

export async function rooms({ api, team, project }: Context) {
  const channels = await api.read<Channel[]>('v1/messaging/channels?teamId=' + team)
  const agents = await api.read<Agent[]>('v1/agents?scope=all')
  return channels.filter(c => c.teamId === team && c.projectId === project && c.type === 'standard'
    && c.scope === 'project' && !c.archivedAt && c.viewerIsMember && c.viewerCanPost !== false)
    .map(c => ({ channel: c.id, label: c.label, thread: c.defaultThreadId,
      agents: agents.filter(a => (!a.teamId || a.teamId === team) && a.channelIds.includes(c.id))
        .map(({ id, name }) => ({ id, name })) }))
}

export async function message(scope: Context, channel: string, agent: string, request: string, apply: boolean) {
  const room = (await rooms(scope)).find(c => c.channel === channel)
  check(room && room.agents.some(a => a.id === agent), 'Choose a joined project channel and a bound agent from inspect.')
  const thread = uuid(room.thread)
  check(!process.stdin.isTTY, 'Pipe the message on standard input.')
  let content = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    content += chunk
    check(content.length <= 64_000, 'Message too long.')
  }
  content = content.trim()
  check(content && scope.api.redact(content) === content, 'Supply a nonempty message without credentials.')
  const target = { channel, thread, agent, request }
  if (!apply) return { ...target, characters: content.length }
  const result = await scope.api.read<{ message: { id: string; content: string; threadId: string }
    pendingAgentInvites: unknown[] }>('v1/messaging/threads/' + thread + '/messages',
  { content, agentMentions: [{ type: 'agent', agentId: agent }], clientMessageId: request })
  check(result.message.threadId === thread && result.message.content === content,
    'Message receipt differs. Inspect the original request before retrying.')
  return { ...target, messageId: uuid(result.message.id), pendingInvite: Boolean(result.pendingAgentInvites?.length) }
}

export async function boards({ api, project }: Context) {
  const rows = await api.read<Board[]>(`v1/tasks/projects/${project}/boards`)
  return rows.filter(b => b.projectId === project).map(b => ({ id: uuid(b.id), name: b.name,
    managed: Boolean(b.managedSourceId) }))
}

type Edge = { id: string; key: string; status: string; title: string }
type Task = Edge & { projectId: string; archivedAt: string | null; priority: string; assigneeAgentId: string | null
  type: { role: string } | null; externalLink: unknown; dependencies: Edge[]; blocking: Edge[]
  boardPlacement: { boardId: string; columnId: string } | null }
export type Work = { id: string; triggerId: string | null; status: string; stateReason: string | null
  startedByEventId?: string; endedAt: string | null; goalEnabled: boolean; wakeCount: number
  lastWakeAt: string | null; machineOfflineSince?: string; awaitingAnswerAt: string | null }
type View = { records: Work[]; viewerCanEditBoard: boolean; startableAssignmentTriggers?: { id: string; name: string }[]
  delegated?: { status: string }[]; lastSkip: { reason: string; at: string } | null }

const edge = ({ id, key, status, title }: Edge) => ({ id, key, status, title })
const live = (w: { status: string }) => !['done', 'cancelled', 'failed'].includes(w.status)

export async function ticket({ api, project }: Context, id: string) {
  const path = 'v1/tasks/' + uuid(id)
  const t = await api.read<Task>(path)
  check(t.id === id && t.projectId === project, 'Ticket is outside this project.')
  const v = await api.read<View>(path + '/work')
  const records = v.records.map(({ id, triggerId, status, stateReason, startedByEventId, endedAt, goalEnabled,
    wakeCount, lastWakeAt, machineOfflineSince, awaitingAnswerAt }) => ({ id, triggerId, status, stateReason,
    startedByEventId, endedAt, goalEnabled, wakeCount, lastWakeAt, machineOfflineSince, awaitingAnswerAt }))
  const dependencies = t.dependencies.map(edge)
  const reasons = [
    ...(!['inbox', 'assigned'].includes(t.status) || t.archivedAt !== null ? ['outside_backlog'] : []),
    ...(t.type?.role === 'epic' || t.externalLink ? ['epic_or_external'] : []),
    ...(dependencies.some(d => d.status !== 'done') ? ['dependency'] : []),
    ...(records.some(live) || v.delegated?.some(live) ? ['live_work'] : []),
  ]
  return { ...edge(t), priority: t.priority, assigneeAgentId: t.assigneeAgentId,
    board: t.boardPlacement?.boardId, column: t.boardPlacement?.columnId,
    dependencies, blocking: t.blocking.map(edge), reasons, records,
    triggers: (v.startableAssignmentTriggers ?? []).map(({ id, name }) => ({ id, name })),
    lastSkip: v.lastSkip && { reason: v.lastSkip.reason, at: v.lastSkip.at }, canEdit: v.viewerCanEditBoard }
}

type Session = { id: string; source: string; role: string; state: string; updatedAt: string
  waiting: { kind: string } | null; machine: { id: string | null; label: string } | null
  lineage?: { workId: string; generation: number; active: boolean; threadId: string | null; branch: string | null } }
type Item = { taskId: string; key: string; project: { id: string }; stage: string; stageReason: string | null
  sessions: Session[] }
type DevPage = { items: Item[]; nextCursor: string | null }

export async function writers({ api, project }: Context) {
  const items = await pages<Item>(async suffix => {
    const page = await api.read<DevPage>('v1/executors/dev/work?limit=100' + suffix)
    return { rows: page.items.filter(i => i.project.id === project), next: page.nextCursor }
  })
  return items.map(i => ({ taskId: i.taskId, key: i.key, stage: i.stage, reason: i.stageReason,
    sessions: i.sessions.map(s => ({ id: s.id, source: s.source, role: s.role, state: s.state, updatedAt: s.updatedAt,
      waiting: s.waiting?.kind, computer: s.machine?.id, label: s.machine?.label,
      workId: s.lineage?.workId, generation: s.lineage?.generation, active: s.lineage?.active,
      thread: s.lineage?.threadId, branch: s.lineage?.branch })) }))
}

export async function backlog(scope: Context, board?: string) {
  const selected = (await boards(scope)).filter(b => !board || b.id === board)
  check(!board || selected.length, 'Board unavailable in this project.')
  const rows = []
  const seen = new Set<string>()
  const work = await writers(scope)
  for (const b of selected) {
    const tasks = await pages<Task>(async suffix => {
      const page = await scope.api.page<Task[]>(`v1/tasks/search?boardId=${b.id}&limit=100` + suffix)
      check(page.meta && (!page.meta.hasMore || page.meta.nextCursor))
      return { rows: page.data, next: page.meta.hasMore ? page.meta.nextCursor : null }
    })
    for (const task of tasks) {
      if (task.projectId !== scope.project || seen.has(task.id) || ['done', 'cancelled'].includes(task.status)) continue
      seen.add(task.id)
      const row = await ticket(scope, task.id)
      if (row.board !== b.id || b.managed) row.reasons.push('board_changed_or_managed')
      if (work.some(w => w.taskId === row.id)) row.reasons.push('open_dev_work')
      const ready = !row.reasons.length
      rows.push({ ...row, ready, startable: ready && row.canEdit && !!row.triggers.length })
    }
  }
  return { tickets: rows, ready: rows.filter(t => t.ready).map(t => t.id),
    coverage: 'Visible dependencies and work only. Review code overlap and unlinked sessions separately.' }
}
