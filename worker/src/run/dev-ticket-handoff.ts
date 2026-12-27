import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { devThreadAdmission, lockT3PhysicalThread, physicalT3OrganizePolicy } from '@nessie/executor-manage'
import { publicThreadUrl, t3State, type devT3Connection, type DevT3Client, type SecretResolver } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { coordinationScope } from './dev-ticket-coordination.js'
import { currentWriter, launchGrant, writerModelAllowed, type TicketWriter } from './dev-ticket-writer.js'
import { digest, matchingProjects, type WorkspaceReader } from './dev-ticket-workspace.js'
import { wakeTicketNow } from './ticket-work-delivery.js'

type Thread = Awaited<ReturnType<DevT3Client['read']>>['thread']
const unavailable = () => new Error('The T3 move needs a matching granted Computer and ticket checkout. Do not start another writer.')

/** Only a completed transfer reported by the bound source connection can select a destination.
 * Never search by title, branch alone, or a thread ID supplied by an agent. */
export async function followTicketHandoff(db: PrismaClient, writer: TicketWriter, link: DevThreadLink,
  source: Thread, triggerId: string, resolver: SecretResolver, connect: typeof devT3Connection,
  routes: WorkspaceReader, ring: EncryptionKeyRingInput) {
  const move = source.movedTo
  if (!move || !writer.sessionId || source.threadId !== writer.sessionId || source.projectId !== link.remoteProjectId
    || writer.workUnitId || writer.pendingTurn || writer.publication
    || (await currentWriter(db, writer, link, routes)).isolation !== 'stock') throw unavailable()
  const { teamId, organizationId, taskId } = writer
  const candidates = await db.devEnvironment.findMany({ where: { organizationId, teamId,
    remoteEnvironmentId: move.environmentId, instanceId: { not: null }, machineId: { not: null } }, take: 2 })
  const env = candidates[0]
  if (candidates.length !== 1 || !env?.instanceId || !env.machineId || env.id === link.environmentId) throw unavailable()
  const { instanceId, machineId } = env
  const checkOwner = async (tx: Prisma.TransactionClient) => {
    const owners = await tx.mcpServerInstance.findMany({ where: { organizationId, scopeType: 'user',
      id: { in: [writer.intent.instanceId, instanceId] }, lifecycleState: 'active' }, select: { installedBy: true } })
    if (owners.length !== 2 || !owners[0]?.installedBy || owners[0].installedBy !== owners[1]?.installedBy) throw unavailable()
    return launchGrant(tx, writer, instanceId)
  }
  const grant = await checkOwner(db)
  const eligible = (await routes(writer)).filter(r => r.environmentId === env.id && r.machineId === machineId
    && r.isolation === 'stock' && r.organizationId === organizationId && r.teamId === teamId
    && r.projectId === writer.projectId && digest(r.repository) === digest(writer.intent.repository))
  if (eligible.length !== 1) throw unavailable()
  const { client, credentialDigest } = await connect(db, resolver, organizationId, instanceId, triggerId)
  const { thread } = await client.read(move.threadId, { limit: 1 }, 50)
  const [route] = await matchingProjects(eligible[0]!, client, [thread.projectId])
  const worktree = thread.worktreePath
  if (!route || !worktree || thread.archived || thread.settled || thread.threadId !== move.threadId
    || thread.branch !== writer.branch || !writerModelAllowed(writer, thread, route)) throw unavailable()
  const intent = { ...writer.intent, environmentId: env.id, instanceId, grant, policy: digest(route),
    originalEnvironmentId: writer.intent.originalEnvironmentId ?? link.environmentId, t3ProjectId: thread.projectId }
  return db.$transaction(async tx => {
    await lockT3PhysicalThread(tx, move.threadId)
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${env.id}::uuid FOR UPDATE`
    if (!await tx.devEnvironment.count({ where: env }) || await devThreadAdmission(tx, ring, env, taskId, null)
      || await checkOwner(tx) !== grant) throw unavailable()
    const physical = await physicalT3OrganizePolicy(tx, { threadId: move.threadId, registrationId: env.id,
      environmentId: move.environmentId, executorId: machineId }, { lock: true })
    if (physical.policies.length || physical.holds.length) throw unavailable()
    await currentWriter(tx, writer, link, routes, true)
    const scope = coordinationScope(writer)
    if (await tx.devTicketCoordination.count({ where: { ...scope, OR: [{ status: { in: ['ready', 'sending'] } },
      { leaseUntil: { gt: new Date() } }] } })) throw unavailable()
    const lastRunId = thread.latestRunId ?? null
    if (lastRunId && await tx.devTicketTurn.count({ where: { writerId: writer.id, runId: lastRunId } })) throw unavailable()
    const changed = await tx.devTicketWriter.updateMany({ where: { id: writer.id, machineId: writer.machineId,
      sessionId: writer.sessionId, lastRunId: writer.lastRunId, pendingTurn: null, withdrawnAt: null, releasedAt: null,
      publication: { equals: Prisma.DbNull } }, data: { machineId, intent: intent as Prisma.InputJsonObject,
      sessionId: thread.threadId, worktree, lastRunId, lastWake: null, observed: Prisma.DbNull,
      parentThreadId: thread.parentThreadId ?? null, feedbackClaim: null, feedbackCheckedAt: null } })
    if (!changed.count) throw unavailable()
    await tx.devTicketCoordination.updateMany({ where: { ...scope, kind: 'question',
      status: { in: ['open', 'classified', 'human'] } }, data: { status: 'closed' } })
    const updated = await tx.devThreadLink.update({ where: { id: link.id, threadId: link.threadId,
      environmentId: link.environmentId, credentialDigest: link.credentialDigest }, data: {
      environmentId: env.id, remoteProjectId: thread.projectId, threadId: thread.threadId, credentialDigest,
      openUrl: publicThreadUrl(thread.link), state: t3State(thread.status), waitingKind: null,
      pollPosition: null, requestCheckAt: null, organizeState: Prisma.DbNull, pauseAttemptAt: null, pauseDeliveredAt: null,
    } })
    await currentWriter(tx, { ...writer, intent, machineId, worktree, sessionId: thread.threadId, lastRunId }, updated, routes)
    const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId }, select: { id: true, threadId: true } })
    await wakeTicketNow(tx, work, writer.agentId, null, 'T3 moved this ticket to another verified Computer. '
      + 'Keep session ' + writer.id + '. Imported turns are private. Check the PR and continue with the same writer.')
    return { sessionId: writer.id, environmentId: env.id, state: updated.state, moved: true }
  })
}
