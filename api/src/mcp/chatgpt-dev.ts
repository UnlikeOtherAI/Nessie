import { executorHeartbeatCutoff } from '@nessie/db'
import { liveDevThreadStates, readDevMachines } from '@nessie/executor-manage'
import {
  DevWorkItemSchema, DevWorkSessionSchema, type DevWorkItem, type DevWorkSession,
} from '@nessie/schemas'
import { z } from 'zod'
import { readRecordedDevSession, readRecordedDevWork, readRecordedMachineSessions } from '../services/dev-work.js'
import { devBuildTools } from './tools/dev-builds.js'
import { requireScope } from './scopes.js'
import type { McpToolContext, McpToolDefinition } from './tool-context.js'

const sessionShape = DevWorkSessionSchema.pick({
  id: true, source: true, role: true, state: true, startedAt: true, updatedAt: true,
}).extend({ machineName: z.string().max(200).nullable() }).strict()
const ticketShape = DevWorkItemSchema.pick({
  taskId: true, key: true, title: true, project: true, stage: true, stageReason: true, updatedAt: true,
}).strict()
const workItem = ticketShape.extend({ sessions: z.array(sessionShape).max(50) })
const activity = z.object({ ticket: ticketShape.nullable(), session: sessionShape }).strict()
const machineShape = z.object({
  name: z.string().max(200), status: z.enum(['online', 'offline', 'paused', 'draining', 'error', 'stale']),
  lastSeenAt: z.string().datetime().nullable(), work: z.array(activity).max(64), workTruncated: z.boolean(),
}).strict()

const ticketId = z.string().uuid().describe('The ticket ID (taskId) from the Dev work list.')
const workInput = z.object({
  view: z.enum(['open', 'done']).default('open').describe('Open ticket work or finished ticket work. Defaults to open.'),
  cursor: z.string().min(1).max(400).optional().describe('The nextCursor from the previous page of the same view.'),
  limit: z.number().int().min(1).max(20).default(5).describe('Number of tickets to return, from 1 to 20.'),
  taskId: ticketId.optional().describe('Show only this ticket if it has Dev work in the requested view.'),
}).strict()
const sessionInput = z.object({
  taskId: ticketId, source: DevWorkSessionSchema.shape.source.describe('The source shown for this session on the ticket.'),
  sessionId: DevWorkSessionSchema.shape.id.describe('The session ID (id) shown on the ticket.'),
}).strict()
const machinesInput = z.object({
  machineName: z.string().min(1).max(200).optional().describe('Exact computer display name. Omit for all visible computers.'),
  offset: z.number().int().min(0).max(200).default(0).describe('The nextOffset from the previous page with the same name filter.'),
  limit: z.number().int().min(1).max(20).default(5).describe('Number of computers to return, from 1 to 20.'),
}).strict()

const visibilityFor = (context: McpToolContext) => {
  requireScope(context.scopes, 'coding_sessions_read')
  if (!context.taskVisibilityFor || context.actorContext.actor.actorType !== 'user' || !context.actorContext.tenant.teamId) {
    throw new Error('Dev requires an admitted person in a selected team.')
  }
  return context.taskVisibilityFor(context.actorContext)
}

const machinesFor = (context: McpToolContext) =>
  readDevMachines(context.prisma, context.encryptionKeyRing, context.actorContext)
type Machine = Awaited<ReturnType<typeof machinesFor>>[number]

// Dev › Machines names work on team computers and the person's own computers.
const workMachines = (machines: Machine[]) => new Map(machines.filter(m => m.viewer.owns || m.settings.kind === 'team')
  .map(m => [m.id, m.label.slice(0, 200)]))
const sessionSummary = (s: DevWorkSession, machines: Map<string, string>) => ({
  id: s.id, source: s.source, role: s.role, state: s.state, startedAt: s.startedAt, updatedAt: s.updatedAt,
  machineName: s.machine?.id ? machines.get(s.machine.id) ?? null : null,
})
const ticketSummary = ({ taskId, key, title, project, stage, stageReason, updatedAt }: DevWorkItem) =>
  ({ taskId, key, title, project, stage, stageReason, updatedAt })

const workList: McpToolDefinition = {
  name: 'nessie_dev_work_list', title: 'List ticket development work', effect: 'read',
  description: 'List visible Dev tickets by project, stage and last recorded session status. A session can have no known computer.',
  inputSchema: workInput.shape, outputSchema: { items: z.array(workItem).max(20), nextCursor: z.string().nullable() },
  async run(context, args) {
    const visibility = await visibilityFor(context)
    const { taskId, ...query } = workInput.parse(args)
    try {
      const page = await readRecordedDevWork(context.prisma, context.actorContext, visibility, query, taskId)
      const hasMachines = page.items.some(item => item.sessions.some(s => s.machine))
      const machines = workMachines(hasMachines ? await machinesFor(context) : [])
      return { items: page.items.map(item => ({ ...ticketSummary(item),
        sessions: item.sessions.map(s => sessionSummary(s, machines)) })), nextCursor: page.nextCursor }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      return { code: 'INVALID_CURSOR', error: 'Use the cursor returned by the Dev work list.' }
    }
  },
}

const sessionGet: McpToolDefinition = {
  name: 'nessie_dev_session_get', title: 'Read ticket session status', effect: 'read',
  description: 'Read the last recorded state, role, computer name and timestamps for a coding session on a visible ticket.',
  inputSchema: sessionInput.shape, outputSchema: { session: sessionShape, ticket: ticketShape },
  async run(context, args) {
    const visibility = await visibilityFor(context)
    const input = sessionInput.parse(args)
    const record = await readRecordedDevSession(context.prisma, context.actorContext, visibility, input)
    if (!record) return { code: 'NOT_FOUND', error: 'Ticket session not found.' }
    const machines = workMachines(record.session.machine ? await machinesFor(context) : [])
    return { ticket: ticketSummary(record.item), session: sessionSummary(record.session, machines) }
  },
}

const machineList: McpToolDefinition = {
  name: 'nessie_dev_machine_work_list', title: 'Read computer activity', effect: 'read',
  description: 'Show computer status, last heartbeat and visible recorded coding work, including linked tickets. '
    + 'An empty work list means no visible sessions were reported. A stale or offline computer may have newer local activity.',
  inputSchema: machinesInput.shape,
  outputSchema: { machines: z.array(machineShape).max(20), nextOffset: z.number().int().nullable() },
  async run(context, args) {
    const visibility = await visibilityFor(context)
    const { machineName, offset, limit } = machinesInput.parse(args)
    const visible = (await machinesFor(context)).filter(m => !machineName || m.label === machineName)
    const page = visible.slice(offset, offset + limit)
    if (!page.length) return { machines: [], nextOffset: null }
    const machines = workMachines(page)
    const heartbeats = await context.prisma.executor.findMany({
      where: { organizationId: context.actorContext.tenant.organizationId, id: { in: page.map(m => m.id) } },
      select: { id: true, lastSeenAt: true },
    })
    const seen = new Map(heartbeats.map(m => [m.id, m.lastSeenAt]))
    const byMachine = new Map<string, z.infer<typeof activity>[]>()
    const add = (s: DevWorkSession, ticket: DevWorkItem | null) => {
      const id = s.machine?.id
      if (!id || !machines.has(id)) return
      const live = s.source === 't3' ? liveDevThreadStates.some(state => state === s.state)
        : s.state === 'starting' || s.state === 'working' || s.state === 'waiting'
      if (!live) return
      const work = byMachine.get(id) ?? []
      work.push({ ticket: ticket && ticketSummary(ticket), session: sessionSummary(s, machines) })
      byMachine.set(id, work)
    }
    if (machines.size) {
      const { tickets, other } = await readRecordedMachineSessions(context.prisma, context.actorContext, visibility)
      for (const { item, sessions } of tickets) for (const session of sessions) add(session, item)
      for (const session of other) add(session, null)
    }
    const cutoff = executorHeartbeatCutoff(new Date())
    return { machines: page.map(m => {
      const lastSeenAt = seen.get(m.id)
      const stale = (m.status === 'online' || m.status === 'draining') && (!lastSeenAt || lastSeenAt < cutoff)
      const work = (byMachine.get(m.id) ?? []).sort((a, b) => b.session.updatedAt.localeCompare(a.session.updatedAt)
        || a.session.id.localeCompare(b.session.id))
      return { name: m.label.slice(0, 200), status: stale ? 'stale' : m.status, lastSeenAt: lastSeenAt?.toISOString() ?? null,
        work: work.slice(0, 64), workTruncated: work.length > 64 }
    }), nextOffset: offset + limit < visible.length ? offset + limit : null }
  },
}

export const chatgptDevTools = [workList, sessionGet, machineList, ...devBuildTools].map(definition => ({
  access: 'dev' as const, definition, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}))
export const chatgptDevToolNames = chatgptDevTools.map(tool => tool.definition.name)
