import { setTimeout as delay } from 'node:timers/promises'
import type { DevThreadLink, Prisma } from '@prisma/client'
import { devMachineVisible, lockT3PhysicalThread, matchPhysicalT3Links, organizeT3SessionOnComputer,
  physicalT3OrganizePolicy,
  readPhysicalT3Links, readT3AfterChange, readT3SessionLists, refreshT3OrganizeList, reserveT3GroupCreation,
  retiresT3Thread, t3OrganizeViewer,
  t3TicketOrganizePolicy, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { applyDevT3Organize, createMcpSecretResolver, devT3Connection, devT3OrganizeError,
  readBackDevT3Organize, t3ThreadWorking, type DevT3Client } from '@nessie/mcp-manage'
import { canUserReadRunDerivedRecord, type EncryptionKeyRingInput } from '@nessie/runtime'
import { projectTaskVisibilityWhere } from '@nessie/team-admin'
import { DevSessionOrganizeStateSchema, isT3GroupAction, type AuthorizedActionContext, type DevWorkSession,
  type T3SessionList, type T3ThreadOrganize, type T3ThreadOrganizeResult } from '@nessie/schemas'
import type { RouteDeps } from '../routes/types.js'

type Deps = Pick<RouteDeps, 'prisma' | 'taskVisibilityFor' | 'personDisplays'> & {
  encryptionKeyRing: EncryptionKeyRingInput
}
type Viewer = { organizationId: string; teamId: string; userId: string }
type Target = { executorId: string; threadId: string } | { sessionId: string }
const gone = { ok: false, code: 'gone' } as const
const denied = { ok: false, code: 'denied' } as const
const offline = { ok: false, code: 'offline' } as const

const onTeam = (link: DevThreadLink, viewer: Viewer) =>
  link.organizationId === viewer.organizationId && link.teamId === viewer.teamId

async function canReadTicket(deps: Deps, actor: AuthorizedActionContext, link: DevThreadLink,
  db: Prisma.TransactionClient = deps.prisma) {
  const visibility = await deps.taskVisibilityFor(actor)
  const task = await db.task.findFirst({ where: { id: link.taskId, organizationId: link.organizationId,
    ...(visibility ? projectTaskVisibilityWhere(visibility) : {}) }, select: { runId: true } })
  return Boolean(task && await canUserReadRunDerivedRecord(db, {
    organizationId: link.organizationId, userId: actor.actor.actorId, sourceActor: visibility?.sourceActor,
    uoaIdentity: actor.actionContext.uoaIdentity, runId: task.runId,
  }))
}

async function ownerInstance(db: Prisma.TransactionClient, viewer: Viewer, id: string) {
  return Boolean(await db.mcpServerInstance.count({ where: { id, organizationId: viewer.organizationId,
    installedBy: viewer.userId, scopeType: 'user', scopeId: viewer.userId, lifecycleState: 'active' } }))
}

type Policy = Awaited<ReturnType<typeof physicalT3OrganizePolicy>>
function protection(input: T3ThreadOrganize, holds: Policy['holds'], readable: ReadonlySet<string>) {
  if (!retiresT3Thread(input) || !holds.length) return null
  if (holds.some(entry => !readable.has(entry.link.id))) return denied
  return { ok: false, code: 'ticket_hold', ticketHold: holds[0]!.hold! } as const
}

export async function withT3OrganizeAccess(deps: Deps, actor: AuthorizedActionContext, lists: T3SessionList[]) {
  const { prisma } = deps
  const viewer = await t3OrganizeViewer(prisma, actor)
  if (!viewer) return lists
  const threadIds = [...new Set(lists.flatMap(list => list.snapshot?.rows.map(row => row.id) ?? []))]
  const recordsByThread = new Map<string, Awaited<ReturnType<typeof readPhysicalT3Links>>>()
  for (let start = 0; start < threadIds.length; start += 1000) {
    const batch = await readPhysicalT3Links(prisma, threadIds.slice(start, start + 1000))
    for (const record of batch) {
      const threadId = record.link.threadId!
      const group = recordsByThread.get(threadId) ?? []
      group.push(record)
      recordsByThread.set(threadId, group)
    }
  }
  const hosts = await prisma.executor.findMany({ where: { id: { in: lists.map(list => list.executorId) } },
    select: { id: true, t3ConnectHost: true } })
  const host = new Map(hosts.map(item => [item.id, item.t3ConnectHost]))
  const access = new Map(await Promise.all([...recordsByThread.values()].flat().map(async ({ link }) => {
    const readable = onTeam(link, viewer) && await canReadTicket(deps, actor, link)
    const policy = await t3TicketOrganizePolicy(prisma, link)
    const env = readable ? await prisma.devEnvironment.findUnique({ where: { id: link.environmentId } }) : null
    return [link.id, { readable, canUse: env?.instanceId && await ownerInstance(prisma, viewer, env.instanceId),
      hold: policy.hold }] as const
  })))
  return lists.map(list => {
    const snapshot = list.snapshot
    if (!snapshot) return list
    return { ...list, snapshot: { ...snapshot, rows: snapshot.rows.map(row => {
      const links = matchPhysicalT3Links(recordsByThread.get(row.id) ?? [], {
        executorId: list.executorId, environmentId: snapshot.environmentId,
        threadId: row.id, connectHost: host.get(list.executorId) })
      const entries = links.map(link => access.get(link.id)!)
      const hidden = entries.some(entry => entry.hold && !entry.readable)
      return { ...row, canOrganize: !hidden && (links.length ? entries.some(entry => entry.canUse)
        : snapshot.supportsOrganize === true), supportsArchive: snapshot.supportsArchive === true,
      supportsGroups: snapshot.supportsGroups === true, groupsAvailability: snapshot.groupsAvailability,
      ticketHold: hidden ? null : entries.find(entry => entry.hold)?.hold ?? null }
    }) } }
  })
}

export async function organizeT3ForPerson(deps: Deps, actor: AuthorizedActionContext,
  target: Target, requested: T3ThreadOrganize, connect = devT3Connection): Promise<T3ThreadOrganizeResult> {
  const { prisma } = deps
  const viewer = await t3OrganizeViewer(prisma, actor)
  if (!viewer) return gone
  const scope = { organizationId: viewer.organizationId, teamId: viewer.teamId }
  const named = 'sessionId' in target
    ? await prisma.devThreadLink.findFirst({ where: { ...scope, id: target.sessionId } }) : null
  if ('sessionId' in target && (!named?.threadId || !await canReadTicket(deps, actor, named))) return gone
  const registration = named && await prisma.devEnvironment.findFirst({ where: { ...scope, id: named.environmentId } })
  const executorId = 'executorId' in target ? target.executorId : registration?.machineId
    ?? (registration?.instanceId && await verifiedDevEnvironmentMachine(prisma, scope, registration.instanceId))
  const threadId = 'threadId' in target ? target.threadId : named?.threadId
  if (!executorId || !threadId || !await devMachineVisible(prisma, actor, executorId)) return gone
  let [list] = await readT3SessionLists(prisma, deps.encryptionKeyRing, actor, executorId)
  if (list && !named) list = await refreshT3OrganizeList(prisma, deps.encryptionKeyRing, actor, list, threadId)
  const prior = list?.snapshot?.rows.find(row => row.id === threadId)
  if (!named && list?.enabled && !list.available) return offline
  if (!prior && !named) return list?.enabled && !list.snapshot ? { ok: false, code: 'not_sent' } : gone
  const machine = await prisma.executor.findUnique({ where: { id: executorId }, select: { t3ConnectHost: true } })
  const physical = { executorId, threadId, connectHost: machine?.t3ConnectHost, registrationId: registration?.id,
    environmentId: list?.snapshot?.environmentId ?? registration?.remoteEnvironmentId }
  const initial = await physicalT3OrganizePolicy(prisma, physical)
  const readable = new Set((await Promise.all(initial.links.map(async link => onTeam(link, viewer)
    && await canReadTicket(deps, actor, link) ? link.id : null))).filter(id => id !== null))
  const link = named ?? initial.links.find(candidate => readable.has(candidate.id))
  if (initial.links.length && !link) return protection(requested, initial.holds, readable) ?? gone
  if (requested.action === 'snooze' && Date.parse(requested.snoozedUntil) <= Date.now()) {
    return { ok: false, code: 'refused' }
  }
  const visible = requested.action === 'create_group'
    ? await readT3SessionLists(prisma, deps.encryptionKeyRing, actor) : []
  const groups = visible.flatMap(item => item.snapshot?.rows.map(row => row.group) ?? [])
  const creator = [viewer.organizationId, viewer.teamId, viewer.userId]
  if (!link) {
    if (!list?.available) return offline
    const input = await reserveT3GroupCreation(prisma, requested, creator, groups)
    if (list.snapshot?.supportsOrganize && isT3GroupAction(input.action) && !list.snapshot.supportsGroups) {
      return { ok: false, code: list.snapshot.groupsAvailability === 'disabled' ? 'groups_disabled' : 'groups_unsupported' }
    }
    const result = await organizeT3SessionOnComputer(prisma, deps.encryptionKeyRing, actor, executorId, threadId, input)
    return result.ok ? { ...result, row: { ...result.row, canOrganize: true,
      supportsGroups: list.snapshot?.supportsGroups === true, groupsAvailability: list.snapshot?.groupsAvailability,
      supportsArchive: list.snapshot?.supportsArchive === true, ticketHold: null } } : result
  }
  const env = await prisma.devEnvironment.findFirst({ where: { ...scope, id: link.environmentId } })
  const instance = env?.instanceId
  if (!instance || !await ownerInstance(prisma, viewer, instance)) return gone
  if (!await verifiedDevEnvironmentMachine(prisma, scope, instance, executorId)) return offline
  try {
    const { client, credentialDigest } = await connect(prisma,
      createMcpSecretResolver(prisma, deps.encryptionKeyRing), viewer.organizationId, instance, null)
    if (link.credentialDigest !== credentialDigest) return denied
    const remote = await client.environment()
    if (physical.environmentId && remote.environmentId !== physical.environmentId) return gone
    await client.prepareOrganize(requested)
    const outcome = await prisma.$transaction(async tx => {
      await lockT3PhysicalThread(tx, threadId)
      const page = await client.read(threadId, { limit: 1 }, 50, 4_000)
      const current = await physicalT3OrganizePolicy(tx, { ...physical, environmentId: remote.environmentId,
        registrationId: link.environmentId }, { lock: true })
      const locked = current.policies.find(policy => policy.link.id === link.id)
      if (!locked?.task || locked.link.credentialDigest !== credentialDigest
        || !await canReadTicket(deps, actor, locked.link, tx)
        || !await t3OrganizeViewer(tx, actor) || !await ownerInstance(tx, viewer, instance)
        || !await verifiedDevEnvironmentMachine(tx, scope, instance, executorId)) return { refusal: gone }
      const viewers = await Promise.all(current.holds.map(async ({ link: item }) =>
        onTeam(item, viewer) && await canReadTicket(deps, actor, item, tx) ? item.id : null))
      const held = protection(requested, current.holds, new Set(viewers.filter(id => id !== null)))
      if (held) return { refusal: held }
      if (retiresT3Thread(requested) && t3ThreadWorking(page.thread)) {
        return { refusal: { ok: false, code: 'working' } as const }
      }
      const linkedGroups = requested.action === 'create_group' ? await tx.devThreadLink.findMany({ where: {
        ...scope, taskId: locked.link.taskId, projectId: locked.link.projectId,
      }, select: { organizeState: true } }) : []
      const input = await reserveT3GroupCreation(tx, requested, creator,
        [...groups, page.thread.group, ...linkedGroups.map(row =>
          DevSessionOrganizeStateSchema.safeParse(row.organizeState).data?.group)])
      return { input, failure: await applyDevT3Organize(client, input, page, locked.link) }
    }, { timeout: 30_000 })
    if (outcome.refusal) return outcome.refusal
    return await readT3AfterChange(prisma, threadId, async tx => {
      const result = await readBackDevT3Organize(tx, client, outcome.input, link, outcome.failure ?? null, prior)
      return await t3OrganizeViewer(tx, actor) && await ownerInstance(tx, viewer, instance)
        && await canReadTicket(deps, actor, link, tx)
        && await verifiedDevEnvironmentMachine(tx, scope, instance, executorId)
        ? result : gone
    })
  } catch (error) { return { ok: false, code: devT3OrganizeError(error) } }
}

export async function withTicketT3Organize(deps: Deps, actor: AuthorizedActionContext, sessions: DevWorkSession[]) {
  const { prisma } = deps
  const viewer = await t3OrganizeViewer(prisma, actor)
  if (!viewer) return sessions
  const ids = sessions.filter(session => session.source === 't3').map(session => session.id)
  const links = await prisma.devThreadLink.findMany({ where: { id: { in: ids },
    organizationId: viewer.organizationId, teamId: viewer.teamId, threadId: { not: null } } })
  const byId = new Map(links.map(link => [link.id, link]))
  return Promise.all(sessions.map(async session => {
    const link = byId.get(session.id)
    if (!link?.threadId || !session.organize) return session
    const env = await prisma.devEnvironment.findUnique({ where: { id: link.environmentId } })
    if (!env?.instanceId || !await ownerInstance(prisma, viewer, env.instanceId)) return session
    if (!await verifiedDevEnvironmentMachine(prisma, viewer, env.instanceId, env.machineId ?? undefined)) return session
    const instanceId = env.instanceId
    const key = JSON.stringify([viewer.organizationId, viewer.teamId, viewer.userId, instanceId, link.credentialDigest])
    const [support, physical] = await Promise.all([cachedTicketCapabilities(key, async () => {
      const { client, credentialDigest } = await devT3Connection(prisma,
        createMcpSecretResolver(prisma, deps.encryptionKeyRing), viewer.organizationId, instanceId, null)
      return credentialDigest === link.credentialDigest ? client.organizeCapabilities() : undefined
    }),
      physicalT3OrganizePolicy(prisma, { threadId: link.threadId, registrationId: env.id,
        environmentId: env.remoteEnvironmentId, executorId: env.machineId })])
    const hidden = physical.holds.some(entry => !onTeam(entry.link, viewer))
    const hold = hidden ? null : physical.holds.find(entry => entry.link.id === link.id)?.hold ?? null
    const canOrganize = !!support?.organize && !hidden && physical.holds.every(entry => entry.link.id === link.id)
    return { ...session, organize: { ...session.organize, canOrganize, supportsArchive: !!support?.organize,
      supportsGroups: !!support?.groups, groupsAvailability: support?.groupsAvailability, ticketHold: hold } }
  }))
}

type Capabilities = Awaited<ReturnType<DevT3Client['organizeCapabilities']>> | undefined
const cachedTicketCapabilities = (() => {
  // Rendering hint only. Every mutation independently verifies the live connection and grant.
  const cache = new Map<string, { until: number; lookup: Promise<Capabilities> }>()
  return (key: string, load: () => Promise<Capabilities>) => {
    const now = performance.now()
    const current = cache.get(key)
    if (current && current.until > now) return current.lookup
    if (cache.size >= 256) cache.delete(cache.keys().next().value!)
    const lookup = Promise.race([load().catch(() => undefined), delay(2_000, undefined, { ref: false })])
    cache.set(key, { until: now + 10_000, lookup })
    return lookup
  }
})()
