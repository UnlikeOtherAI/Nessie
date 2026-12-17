import { Prisma, type AgentTicketWork, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere, selectedTeamIdOf } from '@nessie/db'
import { linkedSession, type SecretResolver } from '@nessie/mcp-manage'
import { ticketWorkSessionOriginsOf, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { DEV_STAGE_REASONS, isAdminActor, type AuthorizedActionContext, type DevPullRequest, type DevWorkItem,
  type DevWorkListQuery,
  type DevWorkSession } from '@nessie/schemas'
import { projectTaskVisibilityWhere, readTicketActorDisplay, repositoryFeedbackEventWhere,
  resolveProjectTaskDetailPlacement, loadTicketWorkThreadGate, type ProjectTaskVisibility } from '@nessie/team-admin'
import { z } from 'zod'
import { taskReadableBy, taskViewerOf } from './tasks.js'
import { ticketWorkViewerEntitlements } from './ticket-work-viewer.js'
import { devWorkStage } from './dev-work-stage.js'
import { loadNativeDevSessions } from './dev-native-sessions.js'
import { refreshDevThreads } from './dev-thread-refresh.js'
import { repositoryFeedbackEvent, repositoryFeedbackTriggerWhere } from './repository-feedback-history.js'

const checks = z.object({ passed: z.number(), failed: z.number(), pending: z.number() })
const delivery = z.object({ hold: z.object({}).nullish(), reviewSessionId: z.string().optional() })
const cursor = z.tuple([z.boolean(), z.string().datetime(), z.string().uuid()])
type SortKey = z.infer<typeof cursor>
const key = (item: DevWorkItem): SortKey => [item.stage === 'needs_you', item.updatedAt, item.taskId]
const compare = (a: SortKey, b: SortKey) => Number(b[0]) - Number(a[0]) || b[1].localeCompare(a[1])
  || a[2].localeCompare(b[2])

const pullRequestOf = (work?: AgentTicketWork): DevPullRequest | null => {
  if (!work?.pullRequestUrl || !URL.canParse(work.pullRequestUrl)) return null
  const url = new URL(work.pullRequestUrl)
  const number = Number(url.pathname.split('/').filter(Boolean).at(-1))
  if (url.protocol !== 'https:' || !Number.isSafeInteger(number) || number <= 0) return null
  const state = z.enum(['open', 'merged', 'closed']).safeParse(work.lastPrState?.toLowerCase()).data
  if (!state) return null
  const c = checks.safeParse(work.lastChecks).data
  return { url: url.href, number, state, checks: c ? c.failed ? 'failing' : c.pending
    ? 'pending' : c.passed ? 'passing' : null : null }
}

function workSessions(works: AgentTicketWork[], native: Map<string, DevWorkSession>) {
  const sessions = new Map<string, DevWorkSession>()
  for (const work of works) {
    const origins = ticketWorkSessionOriginsOf(work.sessionOrigins)
    const reviewId = delivery.safeParse(work.deliveryReceipt).data?.reviewSessionId
    for (const id of work.sessionIds) {
      const origin = origins[id]
      const machine = origin?.executorId ?? work.executorId
      if (sessions.has(id)) continue
      const matches = machine ? [] : [...native.values()].filter(row => row.id === id)
      const read = machine ? native.get(machine + '/' + id) : matches.length === 1 ? matches[0] : undefined
      const role = id === reviewId ? 'reviewer' : origin?.role ?? 'implementer'
      sessions.set(id, read ? { ...read, role, startedAt: origin?.startedAt ?? null } : {
        id, role, source: 'native', title: '', state: 'unknown', waiting: null, machine: null,
          provider: null, model: null,
        parentId: null, startedAt: origin?.startedAt ?? null, updatedAt: work.updatedAt.toISOString(), openUrl: null,
        watchPath: machine ? `/dev/${machine}/${encodeURIComponent(id)}` : null,
      })
    }
  }
  return [...sessions.values()]
}

async function readDevWorkRows(prisma: PrismaClient, resolver: SecretResolver | null, actor: AuthorizedActionContext,
  visibility: ProjectTaskVisibility,
  view: DevWorkListQuery['view'] | 'all', taskId?: string) {
  const viewer = taskViewerOf(actor)
  const teamId = selectedTeamIdOf(actor.tenant)
  const scope = { teamId, organizationId: actor.tenant.organizationId }
  const links = await prisma.devThreadLink.findMany({ where: { ...scope, taskId } })
  const candidates = await prisma.task.findMany({ where: { organizationId: scope.organizationId,
    AND: [projectTaskVisibilityWhere(visibility)], ...(taskId ? { id: taskId } : { OR: [{ agentWork: { some: {} } },
      { events: { some: { eventType: 'dev_start_refused' } } },
      { id: { in: links.map(link => link.taskId) } }] }) },
    include: { project: { select: { id: true, name: true } }, externalLink: { select: { externalKey: true } },
      events: { where: { eventType: { in: ['dev_start_admitted', 'dev_start_refused'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      agentWork: { orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] } } })
  const canRead = taskReadableBy(prisma, viewer)
  const tasks = []
  for (const task of candidates) if (task.project && await canRead(task)) tasks.push(task)
  const native = !taskId || tasks.some(task => task.agentWork.some(work => work.sessionIds.length))
    ? await loadNativeDevSessions(prisma, actor) : { readable: new Map<string, DevWorkSession>(), other: [] }
  const visible = new Map(tasks.map(task => [task.id, task.projectId]))
  const readableLinks = links.filter(link => visible.get(link.taskId) === link.projectId)
  // Restrict the projection to already-readable tickets. Never return a local path, subscription,
  // principal, publisher, provider instance, raw policy, prompt or token.
  const writers = visible.size ? await prisma.$queryRaw<Array<{
    id: string; taskId: string; source: string; lineage: NonNullable<DevWorkSession['lineage']>
  }>>`SELECT task_id AS "taskId", source, CASE WHEN source = 't3' THEN id::text ELSE session_id END AS id,
    jsonb_build_object('workId', work_id, 'generation', generation, 'requestKey', request_key,
      'repository', coalesce(intent#>>'{repository,repository}', ''), 'branch', branch, 'base', intent#>>'{repository,base}',
      'threadId', session_id, 'parentThreadId', parent_thread_id, 'head', pr_head,
      'configuredModel', configured->>'model', 'configuredEffort', CASE WHEN source = 't3'
        THEN intent->>'effort' ELSE configured->>'effort' END, 'observedModel', CASE WHEN source = 't3'
        THEN nullif(observed->>'executedModel', 'unknown') ELSE observed->>'model' END,
      'observedEffort', CASE WHEN source <> 't3' OR observed ? 'executedModel' THEN nullif(observed->>'effort', 'unknown') END, 'active', released_at IS NULL AND withdrawn_at IS NULL) AS lineage
    FROM dev_ticket_writers WHERE team_id = ${teamId}::uuid AND organization_id = ${scope.organizationId}::uuid
      AND task_id IN (${Prisma.join([...visible.keys()].map(id => Prisma.sql`${id}::uuid`))})` : []
  const bySession = new Map(writers.map(w => [[w.taskId, w.source, w.id].join('/'), w.lineage]))
  const environments = await prisma.devEnvironment.findMany({ where: { ...scope,
    id: { in: [...new Set(readableLinks.map(link => link.environmentId))] } } })
  const envMachines = new Map(await Promise.all(environments.map(async env => [env.id,
    env.instanceId && env.machineId ? await verifiedDevEnvironmentMachine(prisma, env, env.instanceId, env.machineId)
      : null] as const)))
  const byTask = new Map<string, DevThreadLink[]>()
  const currentLinks = resolver ? await refreshDevThreads(prisma, resolver, readableLinks, environments) : readableLinks
  for (const link of currentLinks) {
    const group = byTask.get(link.taskId) ?? []
    group.push(link)
    byTask.set(link.taskId, group)
  }
  const machines = await prisma.executor.findMany({ where: { organizationId: scope.organizationId,
    id: { in: [...[...envMachines.values()].flatMap(id => id ? [id] : []),
      ...[...native.readable.values()].flatMap(s => s.machine?.id ? [s.machine.id] : [])] } },
    select: { id: true, label: true, devPausedAt: true, devPausedUntil: true } })
  const now = new Date()
  const pausedMachines = new Set(machines.filter(m => m.devPausedAt && (!m.devPausedUntil || m.devPausedUntil > now))
    .map(m => m.id))
  const owners = await prisma.mcpServerInstance.findMany({ where: { installedBy: viewer.userId,
    id: { in: environments.flatMap(e => e.instanceId ? [e.instanceId] : []) } }, select: { id: true } })
  const owned = new Set(environments.filter(e => owners.some(i => i.id === e.instanceId)).map(e => e.id))
  const byMachine = new Map(machines.map(({ id, label }) => [id, { id, label }]))
  const machineByEnv = new Map([...envMachines].map(([envId, id]) => [envId, id ? byMachine.get(id) : null]))
  const rows: { task: (typeof candidates)[number]; item: DevWorkItem;
    sessions: DevWorkSession[]; hasActivity: boolean }[] = []
  for (const task of tasks) {
    if (!task.project) continue
    const projectWork = task.agentWork.filter(w => w.projectId === task.projectId)
    const work = projectWork.find(w => w.endedAt === null) ?? projectWork[0]
    const threadLinks = byTask.get(task.id) ?? []
    const sessions = workSessions(projectWork, native.readable).concat(
      threadLinks.map(link => linkedSession(link, machineByEnv.get(link.environmentId) ?? null)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    for (const session of sessions) {
      const lineage = bySession.get([task.id, session.source, session.id].join('/'))
      if (lineage) {
        session.lineage = lineage
        if (session.source === 't3') session.provider = null
      }
    }
    const pullRequest = pullRequestOf(work)
    const answeredByViewer = sessions.some(s => s.waiting?.answerableHere) || threadLinks.some(l =>
      owned.has(l.environmentId)
      && l.waitingKind !== null) || Boolean(work?.awaitingAnswerAt && task.assigneeUserId === viewer.userId)
    const admission = task.events[0]
    const refusal = z.object({ reason: z.enum(DEV_STAGE_REASONS) }).safeParse(admission?.payload)
    const hasActivity = !!work || threadLinks.length > 0 || !!admission
    if (!taskId && !hasActivity) continue
    const stage = hasActivity ? devWorkStage({ status: work?.status, taskStatus: task.status, pullRequest,
      sessions, pausedMachines,
      refusal: refusal.data?.reason, hold: !!delivery.safeParse(work?.deliveryReceipt).data?.hold, answeredByViewer,
      awaitsAnswer: Boolean(work?.awaitingAnswerAt || task.status === 'awaiting_approval'
        || sessions.some(s => s.waiting !== null) || threadLinks.some(l => l.waitingKind !== null)) })
      : { stage: 'waiting' as const, stageReason: null }
    if (!taskId && view !== 'all' && (stage.stage === 'done') !== (view === 'done')) continue
    const times = [...projectWork.map(w => w.startedAt.toISOString()), ...threadLinks.map(l =>
      l.startedAt.toISOString())]
    const item: DevWorkItem = { ...stage, taskId: task.id,
      key: (task.externalLink?.externalKey ?? task.id).slice(0, 40),
      title: (task.title ?? '').slice(0, 300), project: { id: task.project.id, name: task.project.name.slice(0, 200) },
      board: null, column: null, agent: null, sessions: sessions.slice(0, 50), pullRequest,
        startedAt: times.sort()[0] ?? null,
      updatedAt: [task.updatedAt.toISOString(), admission?.createdAt.toISOString() ?? '',
        work?.updatedAt.toISOString() ?? '',
        sessions[0]?.updatedAt ?? ''].sort().at(-1)! }
    rows.push({ task, item, sessions, hasActivity })
  }
  return { rows, other: native.other, byTask }
}

const paginate = <T extends { item: DevWorkItem }>(rows: T[], query: DevWorkListQuery) => {
  let boundary: SortKey | undefined
  if (query.cursor) {
    try { boundary = cursor.parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString())) }
    catch { throw new RangeError('Invalid work cursor.') }
  }
  const ordered = rows.filter(row => !boundary || compare(key(row.item), boundary) > 0)
    .sort((a, b) => compare(key(a.item), key(b.item)))
  const page = ordered.slice(0, query.limit)
  return { page, nextCursor: ordered.length > page.length
    ? Buffer.from(JSON.stringify(key(page.at(-1)!.item))).toString('base64url') : null }
}

/** Dev's admitted ticket/session summaries as last recorded, without sampling a T3 environment. */
export async function readRecordedDevWork(prisma: PrismaClient, actor: AuthorizedActionContext,
  visibility: ProjectTaskVisibility, query: DevWorkListQuery, taskId?: string) {
  const { rows } = await readDevWorkRows(prisma, null, actor, visibility, query.view, taskId)
  const inView = rows.filter(row => row.hasActivity && (row.item.stage === 'done') === (query.view === 'done'))
  const { page, nextCursor } = paginate(inView, query)
  return { items: page.map(row => row.item), nextCursor }
}

export async function readRecordedDevSession(prisma: PrismaClient, actor: AuthorizedActionContext,
  visibility: ProjectTaskVisibility, input: { taskId: string; source: DevWorkSession['source']; sessionId: string }) {
  const { rows: [row] } = await readDevWorkRows(prisma, null, actor, visibility, 'open', input.taskId)
  const session = row?.sessions.find(s => s.id === input.sessionId && s.source === input.source)
  return row && session ? { item: row.item, session } : null
}

export async function readRecordedMachineSessions(prisma: PrismaClient, actor: AuthorizedActionContext,
  visibility: ProjectTaskVisibility) {
  const { rows, other } = await readDevWorkRows(prisma, null, actor, visibility, 'all')
  return { tickets: rows.map(({ item, sessions }) => ({ item, sessions })), other }
}

async function readDevWorkPage(prisma: PrismaClient, resolver: SecretResolver, actor: AuthorizedActionContext,
  visibility: ProjectTaskVisibility, query: DevWorkListQuery, taskId?: string) {
  const { rows, other, byTask } = await readDevWorkRows(prisma, resolver, actor, visibility, query.view, taskId)
  const { page, nextCursor } = paginate(rows, query)
  const teamId = selectedTeamIdOf(actor.tenant)
  const viewer = taskViewerOf(actor)
  for (const { task, item } of page) {
    const location = await resolveProjectTaskDetailPlacement(prisma, task)
    if (location) {
      item.board = await prisma.board.findUnique({ where: { id: location.boardId }, select: { id: true, name: true } })
      item.column = location.columnId ? (await prisma.boardColumn.findUnique({ where: { id: location.columnId },
        select: { name: true } }))?.name ?? null : null
    }
    const agentId = task.agentWork[0]?.agentId ?? byTask.get(task.id)?.[0]?.agentId
    if (agentId) item.agent = await prisma.agent.findFirst({ where: { AND: [buildVisibleAgentWhere({
      organizationId: actor.tenant.organizationId, teamId, userId: viewer.userId }), { id: agentId }] },
      select: { id: true, name: true } })
  }
  return { rows: page, other, nextCursor }
}

export async function readDevWork(prisma: PrismaClient, resolver: SecretResolver, actor: AuthorizedActionContext,
  visibility: ProjectTaskVisibility, query: DevWorkListQuery) {
  const { rows, other, nextCursor } = await readDevWorkPage(prisma, resolver, actor, visibility, query)
  return { items: rows.map(row => row.item), other, nextCursor }
}

export async function readDevDetail(prisma: PrismaClient, resolver: SecretResolver, actor: AuthorizedActionContext,
  visibility: ProjectTaskVisibility, taskId: string) {
  const { rows: [row] } = await readDevWorkPage(prisma, resolver, actor, visibility, { limit: 1, view: 'open' }, taskId)
  if (!row) return null
  const { item } = row
  const ticketPath = `/projects/${item.project.id}/board?task=${taskId}`
  const organizationId = actor.tenant.organizationId
  if (!row.hasActivity) {
    const id = row.task.assigneeAgentId
    const assignee = id && (await readTicketActorDisplay(prisma, { organizationId,
      teamId: selectedTeamIdOf(actor.tenant), viewerUserId: actor.actor.actorId, agentIds: [id],
      personNames: async () => new Map() })).get(id)
    const agent = assignee && assignee.kind === 'agent' ? { id: assignee.id, name: assignee.name } : null
    return { ...item, agent, ticketPath, threadPath: null, events: [] }
  }
  const work = await prisma.agentTicketWork.findFirst({ where: { taskId, organizationId, projectId: item.project.id },
    orderBy: { updatedAt: 'desc' },
    include: { thread: { select: { channelId: true } } } })
  const gate = work && await loadTicketWorkThreadGate(prisma, { threadId: work.threadId, organizationId,
    teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
    isOrganizationAdmin: isAdminActor(actor), liveEntitlements: await ticketWorkViewerEntitlements(prisma, actor) })
  const teamId = selectedTeamIdOf(actor.tenant)
  const events = await prisma.taskEvent.findMany({ where: { taskId,
    AND: [repositoryFeedbackEventWhere(item.project.id, teamId)] }, take: 200,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const feedback = new Map(events.flatMap(event => {
    const parsed = repositoryFeedbackEvent.safeParse(event.payload)
    return parsed.success && parsed.data.teamId === teamId && parsed.data.projectId === item.project.id
      ? [[event.id, parsed.data] as const] : []
  }))
  const triggerIds = [...new Set([...feedback.values()].map(event => event.triggerId))]
  const readableTriggers = new Set(triggerIds.length ? (await prisma.agentTrigger.findMany({
    where: { id: { in: triggerIds }, ...repositoryFeedbackTriggerWhere(actor, item.project.id) }, select: { id: true },
  })).map(trigger => trigger.id) : [])
  return { ...item, ticketPath,
    threadPath: work && gate ? `/channels/${work.thread.channelId}/threads/${work.threadId}` : null,
    events: [...events.map(e => ({ id: e.id, at: e.createdAt.toISOString(), kind: e.eventType.slice(0, 60),
      sessionId: e.eventType === 'dev_interrupt_pending' ? z.object({ sessionId: z.string().uuid() })
        .safeParse(e.payload).data?.sessionId ?? null : null,
      detail: feedback.get(e.id)?.number ? '#' + feedback.get(e.id)?.number : null,
      repositoryFeedbackStatus: feedback.get(e.id)?.status,
      repositoryTriggerId: readableTriggers.has(feedback.get(e.id)?.triggerId ?? '') ? feedback.get(e.id)?.triggerId : undefined,
    })),
      ...item.sessions.flatMap(s => s.startedAt ? [{ id: s.source + '/' + s.id, at: s.startedAt,
        kind: 'session_started',
        sessionId: s.id, detail: null }] : [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200) }
}
