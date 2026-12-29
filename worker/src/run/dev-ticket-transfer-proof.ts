import { isTicketAudienceLineage } from '@nessie/mcp-manage'
import { executorTakesWork, physicalT3OrganizePolicy } from '@nessie/executor-manage'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { sessionHistoryKey } from '../control/ticket-session-history.js'
import { mergedWriterTarget } from '../control/verified-writer-merge.js'
import { authorizeDevThread } from './dev-thread-authority.js'
import { sameRepository, ticketPeerRegistration, type Discovery } from './dev-ticket-import.js'
import { identity, importReference, inactivePage, observedRun, pullLinks,
  type Page } from './dev-ticket-import-proof.js'
import { canRecordMerge } from './dev-ticket-record-merge.js'
import { currentWorkspace, endedWriter, launchGrant, readWriter, type TicketWriter } from './dev-ticket-writer.js'
import { digest, matchingProjects, type TicketWorkspace } from './dev-ticket-workspace.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type Db = Prisma.TransactionClient
export const transferChanged = () => new Error('Recheck the transfer, both Computers, the merged PR and pending work.')
const move = z.object({
  sessionId: z.string().uuid(), mode: z.literal('transferred'), environmentId: z.string().uuid(),
  t3ProjectId: z.string(), audience: z.unknown(),
  departure: z.object({ environmentId: z.string().uuid(), projectId: z.string(),
    key: z.string(), stamp: z.string() }).nullish(),
})
const where = (writerId: string) => ({ writerId, receipt: { path: ['mode'], equals: 'transferred' } })

export function transferStamp(writer: TicketWriter, thread: Page['thread'], grant: string,
  credential: string, route: TicketWorkspace) {
  return digest(['ticket-departure:1', writer.id, writer.workId, writer.generation, writer.assignmentRevision,
    grant, credential, digest(route), identity(thread)])
}

export async function transferRequests(db: Db, writer: TicketWriter) {
  if (!writer.intent.originalEnvironmentId || writer.workUnitId) return []
  return db.devTicketTurn.findMany({ where: where(writer.id), select: { requestKey: true },
    orderBy: { requestKey: 'asc' } })
}

async function ticketTurn(db: Db, writer: TicketWriter, runId: string | null | undefined,
  kind: 'stamped' | 'legacy' | 'launch') {
  if (!runId) return false
  const launch = kind === 'launch'
  const rows = await db.devTicketTurn.findMany({ where: { writerId: writer.id, runId,
    ...(launch ? { requestKey: writer.requestKey } : {}) }, take: 2 })
  // An exact departure stamp proves the last turn even when the send has
  // no audience. This check confers no permission to read its contents.
  if (kind === 'stamped') return rows.length === 1
  const row = rows[0]
  const receipt = z.object({ audience: z.unknown(), launch: z.boolean().optional() }).safeParse(row?.receipt).data
  return rows.length === 1 && isTicketAudienceLineage(receipt?.audience, writer.projectId)
    && (!launch || receipt?.launch && row?.requestKey === writer.requestKey)
}

// A departure never places or resumes work. Respect the owner's pause
// and the current grant without taking a launch slot or a placement lock.
async function transferGrant(db: Db, deps: Discovery, env: Parameters<typeof ticketPeerRegistration>[2]) {
  if (!await ticketPeerRegistration(db, deps, env)) throw transferChanged()
  const machine = await db.executor.findUnique({ where: { id: env.machineId },
    select: { ownerPausedAt: true, devPausedAt: true, devPausedUntil: true, status: true,
      lastSeenAt: true, removedAt: true } })
  const now = new Date()
  if (!executorTakesWork(machine, now)
    || machine?.devPausedAt && (!machine.devPausedUntil || machine.devPausedUntil > now)) throw transferChanged()
  return launchGrant(db, deps.writer, env.instanceId)
}

// A transfer launches a separate writer turn on the destination, unlike a
// native T3 import. Never use history as a grant, or look up a thread by title
// or branch. Resolve a usage record only inside a newly authorised route.
async function proveTransfer(db: Db, ctx: BuiltinToolRuntimeContext, deps: Discovery, requestKey: string,
  pinnedProject?: string) {
  const writer = await readWriter(db, deps.writer.id)
  const link = await db.devThreadLink.findUniqueOrThrow({ where: { id: deps.link.id } })
  if (!writer?.releasedAt || !writer.withdrawnAt || !link.threadId || writer.agentId !== ctx.agentId
    || writer.workId !== deps.writer.workId || writer.workUnitId || writer.intent.importSuccessor
    || writer.pendingTurn || writer.intent.importWatch || writer.intent.archiveRetirement
    || !writer.intent.originalEnvironmentId || deps.route.isolation !== 'stock') throw transferChanged()
  const target = await mergedWriterTarget(db, writer, link, true)
  if (!target?.head || target.triggerId !== deps.triggerId || await canRecordMerge(db, writer) !== target.triggerId
    || !await db.agentTicketWork.count({ where: { id: writer.workId, awaitingAnswerAt: null,
      task: { archivedAt: null, assigneeAgentId: writer.agentId, assigneeUserId: null,
        status: { in: ['review', 'in_progress'] } } } })
    || await db.devTicketWriter.count({ where: { taskId: writer.taskId, releasedAt: null } })) throw transferChanged()
  await endedWriter(db, writer, link)
  const route = await currentWorkspace(db, writer, link, deps.readRoutes)
  if (digest(route) !== digest(deps.route)) throw transferChanged()
  const currentAuth = await authorizeDevThread(ctx, link.environmentId, writer.taskId)
  if (currentAuth.workId !== writer.workId || currentAuth.triggerId !== target.triggerId
    || currentAuth.env.instanceId !== writer.intent.instanceId
    || !currentAuth.env.remoteEnvironmentId) throw transferChanged()
  const row = await db.devTicketTurn.findUniqueOrThrow({ where: { writerId_requestKey: { writerId: writer.id,
    requestKey } } })
  const receipt = move.safeParse(row.receipt).data
  if (!receipt || receipt.sessionId !== writer.id || !isTicketAudienceLineage(receipt.audience, writer.projectId)) {
    throw transferChanged()
  }
  const { departure } = receipt
  const environmentId = departure?.environmentId ?? writer.intent.originalEnvironmentId
  const auth = await authorizeDevThread(ctx, environmentId, writer.taskId)
  const { id, instanceId, machineId, remoteEnvironmentId } = auth.env
  if (!remoteEnvironmentId || !machineId || auth.workId !== writer.workId || auth.teamId !== writer.teamId
    || auth.projectId !== writer.projectId || auth.triggerId !== target.triggerId) throw transferChanged()
  const env = { id, instanceId, machineId, remoteEnvironmentId }
  const grant = await transferGrant(db, deps, env)
  const { organizationId, teamId, projectId, taskId } = writer
  const { connect, resolver, triggerId } = deps
  const current = await connect(deps.db, resolver, organizationId, writer.intent.instanceId, triggerId)
  if (current.credentialDigest !== link.credentialDigest
    || !(await matchingProjects(route, current.client, [link.remoteProjectId])).length) throw transferChanged()
  const latest = await current.client.read(link.threadId, { limit: 1 }, 50, 4_000)
  const dest = latest.thread
  if (dest.threadId !== link.threadId || !dest.archived || !dest.settled || dest.pinned
    || dest.projectId !== link.remoteProjectId || dest.latestRunId !== writer.lastRunId
    || dest.branch !== writer.branch || !inactivePage(latest) || !observedRun(latest)) throw transferChanged()

  const history = await db.devTicketSessionHistory.findMany({ where: { taskId, writerId: writer.id, wasBound: true } })
  let sourceKey = departure?.key
  if (!departure) {
    // Older records have no source stamp. Only a single direct transfer
    // with both actual bindings and the original MCP launch can qualify.
    const here = await db.devEnvironment.findUniqueOrThrow({ where: { id: link.environmentId } })
    if (!here.remoteEnvironmentId || receipt.environmentId !== link.environmentId
      || receipt.t3ProjectId !== dest.projectId || history.length !== 2
      || await db.devTicketTurn.count({ where: where(writer.id) }) !== 1) throw transferChanged()
    const key = sessionHistoryKey(writer, here.remoteEnvironmentId, dest.projectId, dest.threadId)
    const root = history.find(r => r.role === 'writer' && !r.parentKey)
    if (!root || !history.some(r => r.role === 'import' && r.parentKey === root.sessionKey && r.sessionKey === key)) {
      throw transferChanged()
    }
    sourceKey = root.sessionKey
  }
  if (!sourceKey || !history.some(r => r.sessionKey === sourceKey)) throw transferChanged()
  const remote = await connect(deps.db, resolver, organizationId, instanceId, triggerId)
  const bases = (await deps.readRoutes(writer)).filter(r => r.environmentId === id && r.machineId === machineId
    && r.isolation === 'stock' && sameRepository(r.repository, route.repository))
  if (bases.length !== 1 || !bases[0]) throw transferChanged()
  const pinned = departure?.projectId ?? pinnedProject
  const ids = pinned ? [pinned] : (await remote.client.projects()).map(p => p.id)
  const usages = await db.devUsageThread.findMany({ where: { organizationId, teamId, projectId, taskId,
    environmentId: id, role: 'implementer' }, select: { threadId: true } })
  const matches = usages.flatMap(u => ids.filter(p => sessionHistoryKey(writer, remoteEnvironmentId, p, u.threadId)
    === sourceKey).map(project => ({ project, threadId: u.threadId })))
  const source = matches[0]
  if (!source || matches.length !== 1
    || currentAuth.env.remoteEnvironmentId === remoteEnvironmentId && source.threadId === dest.threadId) {
    throw transferChanged()
  }
  const [prior] = await matchingProjects(bases[0], remote.client, [source.project])
  if (!prior) throw transferChanged()
  const physical = { threadId: source.threadId, executorId: machineId, registrationId: id,
    environmentId: remoteEnvironmentId }
  if ((await physicalT3OrganizePolicy(db, physical)).links.length) throw transferChanged()
  const page = await remote.client.read(source.threadId, departure ? { limit: 1 }
    : { messages: true, afterPosition: -1, limit: 1 }, 50, 4_000)
  const t = page.thread
  if (t.threadId !== source.threadId || t.projectId !== source.project || !inactivePage(page) || !observedRun(page)
    || t.pinned || t.branch !== writer.branch
    || !await ticketTurn(db, writer, t.latestRunId, departure ? 'stamped' : 'legacy')) throw transferChanged()
  const stamp = transferStamp(writer, t, grant, remote.credentialDigest, prior)
  if (departure) {
    if (stamp !== departure.stamp) throw transferChanged()
  } else {
    const first = page.items[0]
    if (first?.position !== 0 || first.createdBy !== 'agent' || first.creationSource !== 'mcp'
      || first.type !== 'user_message' || !await ticketTurn(db, writer, first.runId, 'launch')) throw transferChanged()
  }
  if (await transferGrant(db, deps, env) !== grant || await canRecordMerge(db, writer) !== target.triggerId) {
    throw transferChanged()
  }
  await endedWriter(db, writer, link)
  const key = digest(['transfer-settle:1', requestKey, sourceKey, stamp, link.credentialDigest, writer.intent.grant,
    writer.intent.policy, identity(dest), target.sha, target.head])
  const saved = writer.intent.transferSettlements?.[requestKey]
  if (saved && saved.key !== key) throw transferChanged()
  const snapshot = digest([key, t.updatedAt, t.archived, t.settled, t.settledAt ?? null, pullLinks(t), pullLinks(dest)])
  return { key, saved, snapshot, transferRef: importReference(snapshot), requestKey, writer, link,
    destination: { client: current.client, environmentId: currentAuth.env.remoteEnvironmentId,
      registrationId: link.environmentId, projectId: dest.projectId },
    target: { ...target, head: target.head }, page, physical, client: remote.client,
    pulls: [...(t.pullRequests ?? []), ...(dest.pullRequests ?? [])] }
}

export type TransferCandidate = Awaited<ReturnType<typeof proveTransfer>>

// A return to a Computer may leave several visible old threads in this
// project. Never excuse a match by branch or thread ID alone. Each sibling
// needs its own recorded departure and the same proof as the selected one.
export async function transferCandidate(db: Db, ctx: BuiltinToolRuntimeContext, deps: Discovery,
  requestKey: string, pinnedProject?: string): Promise<TransferCandidate> {
  const c = await proveTransfer(db, ctx, deps, requestKey, pinnedProject)
  // Do the full branch scans and repository API calls outside row locks.
  // The locked recheck only reads the two exact sessions and their grants.
  if (pinnedProject) return c
  const source = { ...c.physical, projectId: c.page.thread.projectId, client: c.client }
  const dest = c.destination
  const same = dest.environmentId === source.environmentId && dest.projectId === source.projectId
  for (const scope of same ? [source] : [source, dest]) {
    const pages = await scope.client.branchThreads(scope.projectId, c.writer.branch, true)
    for (const page of pages) {
      const { thread } = page
      if (scope === source && thread.threadId === source.threadId) {
        if (identity(thread) !== identity(c.page.thread) || pullLinks(thread) !== pullLinks(c.page.thread)
          || !inactivePage(page) || !observedRun(page) || thread.pinned) throw transferChanged()
        continue
      }
      const key = sessionHistoryKey(c.writer, scope.environmentId, scope.projectId, thread.threadId)
      const peers = await db.devTicketTurn.findMany({ where: { writerId: c.writer.id,
        receipt: { path: ['departure', 'key'], equals: key } }, select: { requestKey: true }, take: 2 })
      const peer = peers[0]
      if (!peer || peers.length !== 1 || peer.requestKey === requestKey) throw transferChanged()
      const sibling = await proveTransfer(db, ctx, deps, peer.requestKey, scope.projectId)
      if (sibling.physical.registrationId !== scope.registrationId
        || identity(sibling.page.thread) !== identity(thread)
        || pullLinks(sibling.page.thread) !== pullLinks(thread)) throw transferChanged()
      c.pulls.push(...(thread.pullRequests ?? []))
    }
  }
  return c
}
