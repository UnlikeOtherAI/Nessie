import type { DevThreadLink, PrismaClient } from '@prisma/client'
import { memberCanUseTeamSection } from '@nessie/db'
import { checkT3Organize, devMachineVisible, organizeT3SessionOnComputer, readT3SessionLists, t3TicketOrganizePolicy,
  verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { changeDevT3Thread, createMcpSecretResolver, devT3Connection, DevT3Error, DevT3Refusal,
  t3ThreadWorking } from '@nessie/mcp-manage'
import { consumeActorHumanAuthority, type EncryptionKeyRingInput } from '@nessie/runtime'
import { isT3GroupAction, type AuthorizedActionContext, type DevWorkSession, type T3SessionList,
  type T3ThreadOrganize, type T3ThreadOrganizeResult } from '@nessie/schemas'
import type { RouteDeps } from '../routes/types.js'
import { getTask } from './tasks.js'

type Deps = Pick<RouteDeps, 'prisma' | 'taskVisibilityFor' | 'personDisplays'> & {
  encryptionKeyRing: EncryptionKeyRingInput
}
type Viewer = { organizationId: string; teamId: string; userId: string }
type Target = { executorId: string; threadId: string } | { sessionId: string }

async function canOrganizeFor(prisma: PrismaClient, actor: AuthorizedActionContext): Promise<Viewer | null> {
  const { organizationId, teamId } = actor.tenant
  const userId = actor.actor.actorId
  if (actor.actor.actorType !== 'user' || !teamId || !await memberCanUseTeamSection(prisma, teamId, userId, 'dev')) return null
  if (actor.actionContext.uoaIdentity) {
    const current = await consumeActorHumanAuthority(prisma, actor)
    if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
      || !current.entitlements.teamIds.includes(teamId)) return null
  } else if (!await prisma.teamMember.count({ where: { teamId, userId } })) return null
  return { organizationId, teamId, userId }
}

async function canReadTicket(deps: Deps, actor: AuthorizedActionContext, link: DevThreadLink) {
  return Boolean(await getTask(deps.prisma, link.taskId, link.organizationId,
    await deps.taskVisibilityFor(actor), actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays))
}

async function ownerEnvironments(db: PrismaClient, viewer: Viewer, machineIds: string[]) {
  if (!machineIds.length) return []
  return db.devEnvironment.findMany({ where: { organizationId: viewer.organizationId, teamId: viewer.teamId,
    machineId: { in: machineIds }, instanceId: { not: null },
  }, select: { id: true, machineId: true, instanceId: true } }).then(async environments => {
    const owned = await db.mcpServerInstance.findMany({ where: {
      id: { in: environments.flatMap(env => env.instanceId ? [env.instanceId] : []) },
      organizationId: viewer.organizationId, installedBy: viewer.userId, scopeType: 'user', scopeId: viewer.userId,
      lifecycleState: 'active',
    }, select: { id: true } })
    const ids = new Set(owned.map(instance => instance.id))
    return environments.filter(env => env.instanceId && ids.has(env.instanceId))
  })
}

export async function withT3OrganizeAccess(deps: Deps, actor: AuthorizedActionContext, lists: T3SessionList[]) {
  const viewer = await canOrganizeFor(deps.prisma, actor)
  if (!viewer) return lists
  const envs = await ownerEnvironments(deps.prisma, viewer, lists.map(list => list.executorId))
  const links = await deps.prisma.devThreadLink.findMany({ where: { organizationId: viewer.organizationId,
    teamId: viewer.teamId, OR: envs.flatMap(env => {
      const ids = lists.find(list => list.executorId === env.machineId)?.snapshot?.rows.map(row => row.id)
      return ids?.length ? [{ environmentId: env.id, threadId: { in: ids } }] : []
    }) } })
  const holds = new Map<string, Awaited<ReturnType<typeof t3TicketOrganizePolicy>>['hold']>()
  await Promise.all(links.map(async link => {
    if (!link.threadId) return
    const env = envs.find(item => item.id === link?.environmentId)
    if (!env?.machineId) return
    const policy = await t3TicketOrganizePolicy(deps.prisma, link)
    if (policy.hold) {
      // The person can see the local thread without necessarily seeing its ticket.
      const hold = await canReadTicket(deps, actor, link) ? policy.hold : null
      holds.set(env.machineId + '/' + link.threadId, hold)
    }
  }))
  return lists.map(list => {
    if (!list.snapshot) return list
    const connected = Boolean(list.snapshot.supportsOrganize || envs.some(env => env.machineId === list.executorId))
    return { ...list, snapshot: { ...list.snapshot, rows: list.snapshot.rows.map(row => {
      const key = list.executorId + '/' + row.id
      return { ...row, canOrganize: connected && (!holds.has(key) || Boolean(holds.get(key))),
        supportsArchive: list.snapshot?.supportsArchive === true,
        supportsGroups: list.snapshot?.supportsGroups === true,
        ticketHold: holds.get(key) ?? null }
    }) } }
  })
}

export async function organizeT3ForPerson(deps: Deps, actor: AuthorizedActionContext,
  target: Target, input: T3ThreadOrganize, connect = devT3Connection): Promise<T3ThreadOrganizeResult> {
  const { prisma } = deps
  const viewer = await canOrganizeFor(prisma, actor)
  const gone = { ok: false, code: 'gone' } as const
  if (!viewer) return gone
  const scope = { organizationId: viewer.organizationId, teamId: viewer.teamId }
  let link = 'sessionId' in target ? await prisma.devThreadLink.findFirst({
    where: { ...scope, id: target.sessionId },
  }) : null
  if ('sessionId' in target && (!link?.threadId || !await canReadTicket(deps, actor, link))) return gone
  const linkedEnv = link && await prisma.devEnvironment.findFirst({ where: { ...scope, id: link.environmentId } })
  const executorId = 'executorId' in target ? target.executorId : linkedEnv?.machineId
  const threadId = 'threadId' in target ? target.threadId : link?.threadId
  if (!executorId || !threadId || !await devMachineVisible(prisma, actor, executorId)) return gone
  const [list] = await readT3SessionLists(prisma, deps.encryptionKeyRing, actor, executorId)
  if (!list) return gone
  if (!list.available) return { ok: false, code: 'offline' }
  const prior = list.snapshot?.rows.find(row => row.id === threadId)
  if (!prior && !link) return gone
  const envs = await ownerEnvironments(prisma, viewer, [executorId])
  const environments = await prisma.devEnvironment.findMany({ where: { ...scope, machineId: executorId },
    select: { id: true } })
  const linkScope = { ...scope, threadId, environmentId: { in: environments.map(env => env.id) } }
  if (!link) link = await prisma.devThreadLink.findFirst({ where: linkScope })
  if (!link) {
    if (list.snapshot?.supportsOrganize && isT3GroupAction(input.action) && !list.snapshot.supportsGroups) {
      return { ok: false, code: 'groups_unsupported' }
    }
    const result = await organizeT3SessionOnComputer(prisma, deps.encryptionKeyRing, actor, executorId, threadId, input,
      async tx => !await tx.devThreadLink.count({ where: linkScope }))
    return result.ok ? { ...result, row: { ...result.row, canOrganize: true,
      supportsGroups: list.snapshot?.supportsGroups === true, supportsArchive: list.snapshot?.supportsArchive === true,
      ticketHold: null } } : result
  }
  const env = envs.find(item => item.id === link.environmentId)
  if (!env?.instanceId || !await canReadTicket(deps, actor, link)) return gone
  const instance = env.instanceId
  if (!await verifiedDevEnvironmentMachine(prisma, scope, instance, executorId)) return { ok: false, code: 'offline' }
  if (input.action === 'snooze' && Date.parse(input.snoozedUntil) <= Date.now()) return { ok: false, code: 'refused' }
  try {
    const { client, credentialDigest } = await connect(prisma,
      createMcpSecretResolver(prisma, deps.encryptionKeyRing), viewer.organizationId, instance, null)
    if (link && link.credentialDigest !== credentialDigest) return { ok: false, code: 'denied' }
    if (list.snapshot && (await client.environment()).environmentId !== list.snapshot.environmentId) return gone
    const page = await client.read(threadId, { limit: 1 }, 50)
    return await prisma.$transaction(async tx => {
      if (!link) return gone
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${link.taskId}::uuid FOR SHARE`
      await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id = ${link.id}::uuid FOR SHARE`
      const policy = await t3TicketOrganizePolicy(tx, link)
      if (!policy.task) return gone
      const refusal = checkT3Organize(input, policy, t3ThreadWorking(page.thread))
      if (refusal) {
        if (refusal.ticketHold && link && !await canReadTicket(deps, actor, link)) return gone
        return refusal
      }
      if (!await canOrganizeFor(prisma, actor) || !await verifiedDevEnvironmentMachine(tx, scope, instance, executorId))
        return gone
      return changeDevT3Thread(tx, client, input, page, link, prior)
    }, { timeout: 45_000 })
  } catch (error) {
    if (error instanceof DevT3Refusal && error.code === 'thread_not_found') return gone
    if (error instanceof DevT3Error) return { ok: false, code: error.state === 'signed_out' ? 'denied' : 'unknown' }
    throw error
  }
}

export async function withTicketT3Organize(deps: Deps, actor: AuthorizedActionContext,
  sessions: DevWorkSession[]): Promise<DevWorkSession[]> {
  const viewer = await canOrganizeFor(deps.prisma, actor)
  if (!viewer) return sessions
  const ids = sessions.filter(session => session.source === 't3' && session.machine).map(session => session.id)
  if (!ids.length) return sessions
  const links = await deps.prisma.devThreadLink.findMany({ where: { id: { in: ids },
    organizationId: viewer.organizationId, teamId: viewer.teamId, threadId: { not: null } } })
  const byId = new Map(links.map(link => [link.id, link]))
  const machineIds = [...new Set(sessions.flatMap(session => session.machine?.id ? [session.machine.id] : []))]
  const envs = await ownerEnvironments(deps.prisma, viewer, machineIds)
  const lists = await Promise.all(
    machineIds.map(id => readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, id)),
  )
  const snapshots = new Map(lists.flatMap(list => list.map(item => [item.executorId, item.snapshot] as const)))
  return Promise.all(sessions.map(async session => {
    const link = byId.get(session.id)
    const machine = session.machine
    if (!machine?.id || !link?.threadId || !session.organize) return session
    const env = envs.find(item => item.id === link.environmentId && item.machineId === machine.id)
    if (!env?.instanceId) return session
    const policy = await t3TicketOrganizePolicy(deps.prisma, link)
    const snapshot = snapshots.get(machine.id)
    const row = snapshot?.rows.find(item => item.id === link.threadId)
    const state = row ? { settled: row.settled, settledAt: row.settledAt, archived: row.archived,
      archivedAt: row.archivedAt, pinned: row.pinned, snoozed: row.snoozed,
      snoozedUntil: row.snoozedUntil, group: row.group }
      : session.organize
    return { ...session, organize: { ...session.organize, ...state, canOrganize: Boolean(policy.task),
      supportsArchive: snapshot?.supportsArchive === true, supportsGroups: snapshot?.supportsGroups === true,
      ticketHold: policy.hold } }
  }))
}
