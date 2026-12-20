import { createHash, randomUUID } from 'node:crypto'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { memberCanUseTeamSection, projectInTeamWhere } from '@nessie/db'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { foldT3ThreadGroupName, type AuthorizedActionContext, type T3ThreadGroup, type T3ThreadOrganize,
  type T3ThreadOrganizeResult } from '@nessie/schemas'

type Link = Pick<DevThreadLink, 'id' | 'organizationId' | 'teamId' | 'projectId' | 'taskId' | 'role'>
type Failure = Extract<T3ThreadOrganizeResult, { ok: false }>

export const retiresT3Thread = (input: T3ThreadOrganize) =>
  input.action === 'settle' || input.action === 'archive'

export const t3TicketHoldSentence = (ticket: string) =>
  `It is the main session for ${ticket}, which is still in progress or in review. Finish the ticket first.`

export const t3OrganizeFailureText = (failure: Failure) => {
  switch (failure.code) {
    case 'ticket_hold': return t3TicketHoldSentence(failure.ticketHold?.key ?? 'this ticket')
    case 'working': return 'Still working'
    case 'approval': return 'The session is waiting for approval.'
    case 'archived': return 'Restore the archived session first.'
    case 'group_changed': return 'The group changed. Review the session and try again.'
    case 'not_sent': return 'The change was not sent to the computer.'
    case 'groups_unsupported': return "Thread Groups are unsupported by this computer's T3 Code version."
    case 'groups_disabled': return 'Turn on Thread Groups in Settings → Labs in T3 Code on this computer.'
    case 'access_too_low': return 'The access granted to Nessie is too low for this session.'
    case 'busy': return 'This computer is saving another session change. Try again shortly.'
    case 'organize_unsupported': return "This computer's T3 Code version does not support organizing sessions."
    case 'unknown': return 'The change may still have gone through. Read the session again to check.'
    case 'offline': return 'The computer is offline. Try again when it is back online.'
    case 'refused': return failure.reason ?? 'T3 Code refused the change.'
    default: return 'No access to this ticket session.'
  }
}

export async function t3TicketOrganizePolicy(db: Prisma.TransactionClient, link: Link) {
  const scope = { organizationId: link.organizationId, teamId: link.teamId, taskId: link.taskId,
    projectId: link.projectId }
  const [task, writer] = await Promise.all([
    db.task.findFirst({ where: { id: link.taskId, organizationId: link.organizationId, projectId: link.projectId,
      project: { is: { ...projectInTeamWhere(link.teamId, null), deletedAt: null } } },
    select: { title: true, status: true, assignmentRevision: true, startGeneration: true,
      externalLink: { select: { externalKey: true } } } }),
    db.devTicketWriter.findFirst({ where: { id: link.id, ...scope, source: 't3' },
      select: { releasedAt: true, withdrawnAt: true, workId: true, workUnitId: true, machineId: true,
        assignmentRevision: true, generation: true, workUnit: { select: { generation: true } } } }),
  ])
  const primary = link.role === 'implementer'
  const retired = Boolean(writer && (writer.releasedAt || writer.withdrawnAt || task
    && (writer.assignmentRevision !== task.assignmentRevision
      || writer.generation !== (writer.workUnit?.generation ?? task.startGeneration))))
  const active = primary && !retired
  const hold = task && active && (task.status === 'in_progress' || task.status === 'review')
    ? { taskId: link.taskId, key: task.externalLink?.externalKey || task.title || link.taskId } : null
  return { task, writer, hold, retired }
}

export async function t3OrganizeViewer(db: Prisma.TransactionClient, actor: AuthorizedActionContext) {
  const { organizationId, teamId } = actor.tenant
  const userId = actor.actor.actorId
  if (actor.actor.actorType !== 'user' || !teamId
    || !await memberCanUseTeamSection(db, teamId, userId, 'dev')) return null
  if (actor.actionContext.uoaIdentity) {
    const current = await consumeActorHumanAuthority(db, actor)
    if (current.status !== 'allowed' || current.entitlements.kind !== 'uoa'
      || !current.entitlements.teamIds.includes(teamId)) return null
  } else if (!await db.teamMember.count({ where: { teamId, userId, user: { uoaSub: null },
    team: { project: { organization: { id: organizationId, externalOrgId: null } } },
  } })) return null
  return { organizationId, teamId, userId }
}

function visibleGroup(name: string, visible: Iterable<T3ThreadGroup | null | undefined>) {
  return [...visible].filter((group): group is T3ThreadGroup => Boolean(group)
    && foldT3ThreadGroupName(group!.name) === name).sort((a, b) => a.id.localeCompare(b.id))[0]
}

export function resolveT3GroupCreation(input: T3ThreadOrganize,
  visible: Iterable<T3ThreadGroup | null | undefined>, workflowRunId?: string): T3ThreadOrganize {
  if (input.action !== 'create_group') return input
  const name = foldT3ThreadGroupName(input.name)
  const id = workflowRunId
    ? 'nessie-' + createHash('sha256').update(JSON.stringify([workflowRunId, name])).digest('hex').slice(0, 40)
    : randomUUID()
  return { action: 'group', group: visibleGroup(name, visible) ?? { id, name: input.name } }
}

export async function reserveT3GroupCreation(db: Prisma.TransactionClient, input: T3ThreadOrganize,
  creator: readonly string[], visible: Iterable<T3ThreadGroup | null | undefined>): Promise<T3ThreadOrganize> {
  if (input.action !== 'create_group') return input
  const folded = foldT3ThreadGroupName(input.name)
  const known = visibleGroup(folded, visible)
  if (known) return { action: 'group', group: known }
  const now = new Date()
  await db.$executeRaw`DELETE FROM t3_recent_groups WHERE (creator_key, folded_name) IN (
    SELECT creator_key, folded_name FROM t3_recent_groups WHERE expires_at <= ${now}
    ORDER BY expires_at LIMIT 64 FOR UPDATE SKIP LOCKED)`
  const [group] = await db.$queryRaw<{ id: string; name: string }[]>`
    INSERT INTO t3_recent_groups (creator_key, folded_name, group_id, name, expires_at)
    VALUES (${JSON.stringify(creator)}, ${folded}, ${randomUUID()}, ${input.name}, ${new Date(+now + 60_000)})
    ON CONFLICT (creator_key, folded_name) DO UPDATE SET expires_at = excluded.expires_at
    RETURNING group_id AS id, name`
  return { action: 'group', group: group! }
}

export const lockT3PhysicalThread = (tx: Prisma.TransactionClient, threadId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${threadId}::text, 279092))`

export const readT3AfterChange = <T>(db: PrismaClient, threadId: string,
  read: (tx: Prisma.TransactionClient) => Promise<T>) =>
  db.$transaction(async tx => {
    await lockT3PhysicalThread(tx, threadId)
    return read(tx)
  }, { timeout: 10_000 })

export async function lockT3WriterRows(tx: Prisma.TransactionClient,
  rows: { taskId: string; workId?: string | null; id: string }[]) {
  const ids = (values: string[]) => Prisma.join([...new Set(values)].sort().map(id => Prisma.sql`${id}::uuid`))
  if (!rows.length) return
  await tx.$queryRaw`SELECT id FROM tasks WHERE id IN (${ids(rows.map(row => row.taskId))}) ORDER BY id FOR SHARE`
  const work = rows.flatMap(row => row.workId ? [row.workId] : [])
  if (work.length) await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id IN (${ids(work)})
    ORDER BY id FOR NO KEY UPDATE`
  await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id IN (${ids(rows.map(row => row.id))})
    ORDER BY id FOR NO KEY UPDATE`
}

type PhysicalThread = { threadId: string; environmentId?: string | null; executorId?: string | null;
  registrationId?: string | null; connectHost?: string | null }

/** Includes registrations outside the caller's scope for fail-closed policy only. */
export async function readPhysicalT3Links(db: Prisma.TransactionClient, threadIds: string[]) {
  if (!threadIds.length) return []
  const links = await db.devThreadLink.findMany({ where: { threadId: { in: threadIds } }, orderBy: { id: 'asc' } })
  const [environments, writers] = await Promise.all([
    db.devEnvironment.findMany({ where: { id: { in: links.map(link => link.environmentId) } } }),
    db.devTicketWriter.findMany({ where: { id: { in: links.map(link => link.id) } },
      select: { id: true, machineId: true, workId: true } }),
  ])
  const instances = await db.mcpServerInstance.findMany({ where: { id: {
    in: environments.flatMap(env => env.instanceId ? [env.instanceId] : []),
  } }, select: { id: true, transportConfig: true } })
  const envById = new Map(environments.map(env => [env.id, env]))
  const writerById = new Map(writers.map(writer => [writer.id, writer]))
  const endpointById = new Map(instances.map(instance => [instance.id,
    instance.transportConfig && typeof instance.transportConfig === 'object'
    && !Array.isArray(instance.transportConfig) ? instance.transportConfig.url : null]))
  return links.map(link => {
    const env = envById.get(link.environmentId)
    return { link, environmentId: env?.remoteEnvironmentId, host: endpointById.get(env?.instanceId ?? ''),
      executorId: env?.machineId ?? writerById.get(link.id)?.machineId, workId: writerById.get(link.id)?.workId }
  })
}

export function matchPhysicalT3Links(records: Awaited<ReturnType<typeof readPhysicalT3Links>>, target: PhysicalThread) {
  return records.filter(record => {
    if (record.link.threadId !== target.threadId) return false
    if (target.registrationId && record.link.environmentId === target.registrationId) return true
    if (target.environmentId && record.environmentId) return target.environmentId === record.environmentId
    if (target.executorId && record.executorId === target.executorId) return true
    if (target.connectHost && record.host === 'https://' + target.connectHost + '/mcp') return true
    // Pre-identity registrations can refer to this exact original thread even after a re-pair.
    return !record.environmentId || !target.environmentId
  }).map(record => record.link)
}

export async function physicalT3OrganizePolicy(tx: Prisma.TransactionClient, target: PhysicalThread,
  options: { lock?: boolean; retiringWriterId?: string } = {}) {
  if (options.lock) await lockT3PhysicalThread(tx, target.threadId)
  const records = await readPhysicalT3Links(tx, [target.threadId])
  const links = matchPhysicalT3Links(records, target)
  if (options.lock) {
    const matches = new Set(links.map(link => link.id))
    await lockT3WriterRows(tx, records.filter(({ link }) => matches.has(link.id))
      .map(({ link, workId }) => ({ id: link.id, taskId: link.taskId, workId })))
  }
  const policies = await Promise.all(links.map(async link => ({ link, ...await t3TicketOrganizePolicy(tx, link) })))
  const holds = policies.filter(policy => policy.hold && policy.link.id !== options.retiringWriterId)
  return { links, policies, holds }
}

export function checkT3Organize(
  input: T3ThreadOrganize, policy: Awaited<ReturnType<typeof t3TicketOrganizePolicy>> | null, working: boolean,
): Failure | null {
  if (!retiresT3Thread(input)) return null
  if (policy?.hold) return { ok: false, code: 'ticket_hold', ticketHold: policy.hold }
  if (working) return { ok: false, code: 'working' }
  return null
}
