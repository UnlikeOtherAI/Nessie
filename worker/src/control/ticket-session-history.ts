import type { Prisma, PrismaClient } from '@prisma/client'
import { boardTaskPoolWhere } from '@nessie/team-admin'
import { z } from 'zod'
import { digest } from '../run/dev-ticket-workspace.js'

const uuid = z.string().uuid()
const key = z.string().min(1).max(8192).refine(value => value.trim() === value)
const address = z.object({ environmentId: key, threadId: key }).strict()
const observation = address.extend({
  taskId: uuid, projectId: key, source: z.enum(['writer', 'import', 'child', 'historical']),
  writerId: uuid.nullable(), parent: address.nullable(), pr: z.number().int().positive().nullable(),
  settled: z.boolean(),
}).strict()
const request = z.object({
  organizationId: uuid, teamId: uuid, projectId: uuid, boardId: uuid,
  observations: z.array(observation).min(1).max(5000),
}).strict()
type Observation = z.infer<typeof observation>
type Scope = Pick<z.infer<typeof request>, 'organizationId' | 'teamId' | 'projectId'>
type Stored = Pick<Prisma.DevTicketSessionHistoryCreateManyInput, 'taskId' | 'sessionKey' | 'writerId'
  | 'parentKey' | 'role' | 'prNumber' | 'wasBound'>

// A physical session can appear on two tickets. Its address is useful for an
// equality check only. Do not store a second directory of people's T3 threads.
export function sessionHistoryKey(scope: Scope, environment: string, project: string, thread: string) {
  return digest(['ticket-session-history:1', scope.organizationId, scope.teamId, scope.projectId, environment, project, thread])
}

// The caller holds the current assignment and checked the grant after the T3
// read. Preserve ancestry without changing a previous binding or granting a
// reviewer control. A duplicate observation (including a retry) is a no-op.
export async function rememberTicketChildren(db: Prisma.TransactionClient,
  writer: Scope & { id: string; taskId: string; sessionId: string | null; machineId: string },
  link: { environmentId: string; remoteProjectId: string; threadId: string | null },
  children: Set<string>, expectedRemote?: string) {
  if (!children.size || !link.threadId || writer.sessionId !== link.threadId) return
  const env = await db.devEnvironment.findFirst({ where: { id: link.environmentId, machineId: writer.machineId,
    organizationId: writer.organizationId, teamId: writer.teamId }, select: { remoteEnvironmentId: true } })
  const remote = env?.remoteEnvironmentId
  if (!remote || (expectedRemote && remote !== expectedRemote)) return
  const keyFor = (id: string) => sessionHistoryKey(writer, remote, link.remoteProjectId, id)
  const parentKey = keyFor(link.threadId)
  const scope = { taskId: writer.taskId, writerId: writer.id }
  await db.devTicketSessionHistory.createMany({ skipDuplicates: true, data: [
    { ...scope, sessionKey: parentKey, role: 'writer', wasBound: true },
    ...[...children].filter(id => id !== link.threadId).map(id => ({
      ...scope, sessionKey: keyFor(id), parentKey, role: 'child',
    })),
  ] })
}

// Preserve both addresses before a verified rebind changes the live link.
// A second move keeps the original parent. This index is advisory, including
// when another registration has already recorded the same physical address.
export async function rememberSessionMove(db: Prisma.TransactionClient,
  writer: Scope & { id: string; taskId: string },
  source: { environmentId: string; remoteProjectId: string; threadId: string | null },
  target: { remoteEnvironmentId: string | null; projectId: string; threadId: string }, successorId?: string) {
  if (!source.threadId || !target.remoteEnvironmentId) return
  const old = await db.devEnvironment.findFirst({ where: { id: source.environmentId,
    organizationId: writer.organizationId, teamId: writer.teamId }, select: { remoteEnvironmentId: true } })
  if (!old?.remoteEnvironmentId) return
  const parentKey = sessionHistoryKey(writer, old.remoteEnvironmentId, source.remoteProjectId, source.threadId)
  const sessionKey = sessionHistoryKey(writer, target.remoteEnvironmentId, target.projectId, target.threadId)
  if (sessionKey === parentKey) return
  // The live writer owns mutable PR metadata. A move alone supplies no
  // independent PR evidence. Only the actual binding can set wasBound.
  const scope = { taskId: writer.taskId, writerId: writer.id, wasBound: true }
  await db.devTicketSessionHistory.createMany({ skipDuplicates: true, data: [
    { ...scope, sessionKey: parentKey, role: 'writer' }, { ...scope, sessionKey, role: 'import', parentKey },
  ] })
  // A verified follow-up has its own writer. A prior inventory can already
  // contain the destination and its delegates. Keep the exact parent edge,
  // source and any sibling sessions intact. Nothing here grants control.
  if (successorId) {
    const rebound = await db.devTicketSessionHistory.updateMany({ where: { taskId: writer.taskId,
      writerId: writer.id, sessionKey, role: 'import', parentKey },
    data: { writerId: successorId, wasBound: true } })
    if (rebound.count !== 1) throw invalid()
    await db.$executeRaw`WITH RECURSIVE members(session_key) AS (
      SELECT ${sessionKey}::text
      UNION
      SELECT h.session_key FROM dev_ticket_session_history h JOIN members p ON h.parent_key = p.session_key
        WHERE h.task_id = ${writer.taskId}::uuid AND h.writer_id = ${writer.id}::uuid AND h.role = 'child'
    ) UPDATE dev_ticket_session_history SET writer_id = ${successorId}::uuid
      WHERE task_id = ${writer.taskId}::uuid AND writer_id = ${writer.id}::uuid AND role = 'child'
        AND session_key IN (SELECT session_key FROM members)`
  }
  // The operator may have indexed the destination before this move.
  await db.devTicketSessionHistory.updateMany({ where: { taskId: writer.taskId, writerId: writer.id,
    sessionKey: { in: [parentKey, sessionKey] }, role: { in: ['writer', 'import'] }, wasBound: false },
  data: { wasBound: true } })
}

const invalid = () => new Error('Unverified ticket history. Check the project, session identities and parent links.')
const rowId = (o: Pick<Observation, 'taskId' | 'environmentId' | 'threadId'>) =>
  JSON.stringify([o.taskId, o.environmentId, o.threadId])
const fields = { taskId: true, sessionKey: true, writerId: true, parentKey: true, role: true,
  prNumber: true, wasBound: true } as const
// A ticket can publish or replace a PR between collection and replay.
// The PR is part of the evidence for an independent historical root only.
const same = (a: Stored, b: Stored) => a.taskId === b.taskId && a.sessionKey === b.sessionKey
  && a.writerId === b.writerId && a.parentKey === b.parentKey && a.role === b.role
  && (a.writerId != null || a.prNumber === b.prNumber)

/**
 * One-time operator inventory from explicit T3 move receipts, delegation
 * parents and reviewed historical references. It never imports text, creates
 * a writer, bills a ticket or authorizes a read, a wake, a move or settlement.
 * The caller must check the T3 evidence. Only native writer roots are claims
 * we can independently prove here. Keep everything else advisory.
 */
export async function backfillSessionHistory(prisma: PrismaClient, input: unknown, apply: boolean) {
  const { observations, boardId, ...scope } = request.parse(input)
  const { projectId, organizationId, teamId } = scope
  const byId = new Map(observations.map(o => [rowId(o), o]))
  const taskIds = [...new Set(observations.map(o => o.taskId))]
  const environments = [...new Set(observations.map(o => o.environmentId))]
  const writerIds = [...new Set(observations.flatMap(o => o.writerId ? [o.writerId] : []))]
  if (byId.size !== observations.length) throw invalid()
  return prisma.$transaction(async db => {
    const project = await db.project.findFirst({ where: { id: projectId, organizationId,
      OR: [{ teamId }, { teamId: null, teams: { some: { id: teamId } } }],
      deletedAt: null, archivedAt: null }, select: { id: true } })
    const board = await db.board.findFirst({ where: { id: boardId, organizationId, projectId },
      select: { id: true, isDefault: true } })
    if (!project || !board || await db.task.count({ where: {
      organizationId, projectId, id: { in: taskIds }, ...boardTaskPoolWhere(board),
    } }) !== taskIds.length) throw invalid()
    const computers = await db.devEnvironment.findMany({ where: { organizationId, teamId,
      remoteEnvironmentId: { in: environments }, machineId: { not: null }, instanceId: { not: null } },
      select: { id: true, remoteEnvironmentId: true } })
    // One physical Computer can be registered by multiple team members.
    // A writer must still point at its own local registration.
    const routes = new Map<string, Set<string>>()
    for (const { remoteEnvironmentId, id } of computers) {
      if (!remoteEnvironmentId) continue
      const ids = routes.get(remoteEnvironmentId) ?? new Set<string>()
      ids.add(id)
      routes.set(remoteEnvironmentId, ids)
    }
    if (routes.size !== environments.length) throw invalid()
    const links = await db.devThreadLink.findMany({ where: { ...scope, id: { in: writerIds } },
      select: { id: true, environmentId: true, remoteProjectId: true, taskId: true, threadId: true } })
    const writers = await db.devTicketWriter.findMany({ where: { ...scope, id: { in: writerIds }, source: 't3' },
      select: { id: true, taskId: true, sessionId: true, intent: true } })
    const fingerprint = (o: Observation) => sessionHistoryKey(scope, o.environmentId, o.projectId, o.threadId)
    // A sweep can move a writer between collection and application. Only an
    // actual previous binding proves a root. An operator label is insufficient.
    const bound = await db.devTicketSessionHistory.findMany({ where: { wasBound: true,
      taskId: { in: taskIds }, sessionKey: { in: observations.map(fingerprint) } },
    select: fields })
    const previous = new Map(bound.map(row => [row.taskId + row.sessionKey, row]))
    // A capture from before a follow-up may be replayed after it starts.
    // Only the original writer's own CAS and the bound destination prove the change.
    const successor = new Map<string, string>()
    for (const o of observations) {
      if (o.source !== 'import' || !o.writerId || !o.parent) continue
      const recorded = previous.get(o.taskId + fingerprint(o))
      if (!recorded?.writerId || recorded.writerId === o.writerId) continue
      const parent = byId.get(rowId({ ...o.parent, taskId: o.taskId }))
      const origin = writers.find(w => w.id === o.writerId && w.taskId === o.taskId)
      const transfer = z.object({ importSuccessor: uuid }).safeParse(origin?.intent)
      if (!parent || recorded.role !== 'import' || recorded.parentKey !== fingerprint(parent)
        || !transfer.success || transfer.data.importSuccessor !== recorded.writerId) throw invalid()
      successor.set(rowId(o), recorded.writerId)
    }
    const data = observations.map((o): Stored => {
      const parent = o.parent && byId.get(rowId({ ...o.parent, taskId: o.taskId }))
      const recorded = previous.get(o.taskId + fingerprint(o))
      let writerId = successor.get(rowId(o)) ?? o.writerId
      if (o.source === 'writer') {
        const writer = writers.find(w => w.id === o.writerId && w.taskId === o.taskId)
        if (o.parent || !o.writerId || !writer) throw invalid()
        const current = writer.sessionId === o.threadId && links.some(l => l.id === writer.id && l.taskId === o.taskId
          && l.threadId === o.threadId && routes.get(o.environmentId)?.has(l.environmentId)
          && l.remoteProjectId === o.projectId)
        // A live root in a later inventory may already be the middle of a
        // recorded chain. Preserve its first parent when linking children.
        if (recorded && recorded.writerId !== writerId) throw invalid()
        if (recorded) return recorded
        if (!current) throw invalid()
      } else if (o.source === 'historical') {
        if (o.parent || o.writerId || !o.settled) throw invalid()
      } else {
        if (!parent || o.writerId !== parent.writerId || (!o.writerId && !o.settled)) throw invalid()
        if (o.source === 'import' && (!o.writerId || !['writer', 'import'].includes(parent.source)
          || (o.environmentId === parent.environmentId && !recorded))) throw invalid()
        let ancestor: Observation | undefined = parent
        for (let depth = 0; ancestor.parent; depth++) {
          if (o.source === 'child' && ancestor.source === 'import') {
            writerId = successor.get(rowId(ancestor)) ?? writerId
          }
          ancestor = byId.get(rowId({ taskId: o.taskId, ...ancestor.parent }))
          if (!ancestor || depth >= 64) throw invalid()
        }
      }
      if (recorded && recorded.writerId !== writerId) throw invalid()
      return { taskId: o.taskId, sessionKey: fingerprint(o), parentKey: parent ? fingerprint(parent) : null,
        role: o.source, writerId, prNumber: o.pr, wasBound: o.source === 'writer' }
    })
    const where = { taskId: { in: taskIds }, sessionKey: { in: data.map(o => o.sessionKey) } }
    const expected = new Map(data.map(o => [o.taskId + o.sessionKey, o]))
    const check = async () => {
      const current = await db.devTicketSessionHistory.findMany({ where, select: fields })
      let count = 0
      for (const row of current) {
        const item = expected.get(row.taskId + row.sessionKey)
        if (!item) continue
        if (!same(row, item)) throw invalid()
        count++
      }
      return count
    }
    const existing = await check()
    const missing = data.length - existing
    if (apply && missing) {
      await db.devTicketSessionHistory.createMany({ data, skipDuplicates: true })
      if (await check() !== data.length) throw invalid()
    }
    return { tickets: taskIds.length, sessions: new Set(data.map(o => o.sessionKey)).size,
      memberships: data.length, existing, added: apply ? missing : 0, remaining: apply ? 0 : missing }
  }, { isolationLevel: 'Serializable', timeout: 30_000 })
}
