import { createHash } from 'node:crypto'
import { observedT3Group, saveT3GroupState, type DevT3Client } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema, DevT3GroupStateSchema, foldT3ThreadGroupName, T3ThreadGroupNameSchema,
  type DevT3GroupState, type T3ThreadGroup } from '@nessie/schemas'
import { Prisma, type DevThreadLink } from '@prisma/client'

type Thread = Awaited<ReturnType<DevT3Client['read']>>['thread']
type Scope = Pick<DevThreadLink, 'organizationId' | 'teamId' | 'projectId'>

export const t3GroupStateOf = (link: Pick<DevThreadLink, 'groupState'>) =>
  DevT3GroupStateSchema.safeParse(link.groupState).data

/** T3 allows 80 characters and no control characters in a group name. */
export function projectGroupName(project: string) {
  let name = ''
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    .segment(project.replace(/\p{Cc}+/gu, ' ').trim())) {
    if (name.length + segment.length > 80) break
    name += segment
  }
  return T3ThreadGroupNameSchema.parse(name || 'Project')
}

/**
 * The one group a team's project has on every Computer. T3 Code joins groups by id across its environments, so the
 * id has to be the same everywhere. A group the project already uses comes first, with the name and icon somebody
 * may have given it since. The derived id covers the first session and a race between two of them.
 */
export async function projectT3Group(db: Prisma.TransactionClient, { organizationId, teamId, projectId }: Scope,
  seen: (T3ThreadGroup | undefined)[] = []): Promise<T3ThreadGroup> {
  const scope = { organizationId, teamId, projectId }
  const assigned = await db.devThreadLink.findFirst({
    where: { ...scope, groupState: { path: ['project'], equals: true } },
    orderBy: { lastCheckedAt: { sort: 'desc', nulls: 'last' } }, select: { groupState: true } })
  const known = assigned && t3GroupStateOf(assigned)
  if (known?.choice === 'grouped') return known.group
  const project = await db.project.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } })
  const name = projectGroupName(project.name)
  const rows = await db.devThreadLink.findMany({ where: scope, orderBy: { updatedAt: 'desc' }, take: 200,
    select: { organizeState: true } })
  const groups = new Map<string, T3ThreadGroup>()
  const used = rows.map(row => DevSessionOrganizeStateSchema.safeParse(row.organizeState).data?.group)
  for (const group of [...seen, ...used]) {
    if (group && !groups.has(group.id) && foldT3ThreadGroupName(group.name) === foldT3ThreadGroupName(name)) {
      groups.set(group.id, group)
    }
  }
  for (const [id, group] of groups) {
    // A group that also holds work of another project or team is somebody's own arrangement.
    const at = { path: ['group', 'id'], equals: id }
    if (!await db.devThreadLink.count({ where: { NOT: { teamId, projectId },
      OR: [{ groupState: at }, { organizeState: at }] } })) return group
  }
  const digest = createHash('sha256').update(JSON.stringify([teamId, projectId])).digest('hex')
  return { id: 'nessie-' + digest.slice(0, 40), name }
}

/**
 * Decides under the thread lock, with groups confirmed on for this Computer. A session in any group stays there. One
 * that somebody took out of its group stays out. One that moved here takes along the group it had before. One that
 * Nessie was still putting in a group finishes that, and `wake` says that joining it snoozed the session.
 */
export async function chooseProjectGroup(tx: Prisma.TransactionClient, link: DevThreadLink,
  links: Pick<DevThreadLink, 'groupState'>[], thread: Thread):
  Promise<{ outcome: 'grouped' | 'kept' | 'opted_out'; state: DevT3GroupState
    group: T3ThreadGroup | null; assign: boolean; wake?: boolean }> {
  const known = t3GroupStateOf(link)
  const wanted = known?.choice === 'grouped' && (known.threadId !== thread.threadId || known.joining) ? known : null
  const group = wanted?.group ?? await projectT3Group(tx, link, [thread.group])
  const at = (own: T3ThreadGroup, project: boolean): DevT3GroupState =>
    ({ choice: 'grouped', threadId: thread.threadId, group: own, ...(project ? { project } : {}) })
  const isProject = !wanted || wanted.project === true
  if (thread.group) {
    const same = thread.group.id === group.id
    return { outcome: same ? 'grouped' : 'kept', state: at(thread.group, same && isProject), group: thread.group,
      assign: false, wake: same && thread.snoozed && wanted?.joining === true && wanted.threadId === thread.threadId }
  }
  if (links.some(row => {
    const state = t3GroupStateOf(row)
    return state?.choice === 'none'
      || state?.choice === 'grouped' && state.threadId === thread.threadId && !state.joining
  })) return { outcome: 'opted_out', state: { choice: 'none' }, group: null, assign: false }
  return { outcome: 'grouped', state: at(group, isProject), group, assign: true }
}

/** For a decision under the thread lock, on a read made there. Nothing a slower read still brings is newer. */
export const decideT3Group = (tx: Prisma.TransactionClient, link: DevThreadLink, state: DevT3GroupState) =>
  tx.$executeRaw`UPDATE dev_thread_links SET group_state = ${JSON.stringify(state)}::jsonb
    WHERE id = ${link.id}::uuid AND thread_id = ${link.threadId}`

/** Groups are off on this Computer, or closed to Nessie. A decision somebody made, or a group to take along, stays. */
export async function noteGroupsUnavailable(db: Prisma.TransactionClient, link: DevThreadLink) {
  const checkedAt = new Date().toISOString()
  const known = t3GroupStateOf(link)
  if (!known || known.choice === 'unavailable') return saveT3GroupState(db, link, { choice: 'unavailable', checkedAt })
  if (known.choice === 'grouped' && (known.threadId !== link.threadId || known.joining)) {
    return saveT3GroupState(db, link, { ...known, checkedAt })
  }
}

/** The last look at the group on the Computer a session leaves. A missing one is an opt-out while groups are on. */
export async function rememberMovedGroup(db: Prisma.TransactionClient, client: DevT3Client, link: DevThreadLink,
  thread: Thread) {
  const observed = observedT3Group(link, thread)
  if (observed) return saveT3GroupState(db, link, observed)
  const known = t3GroupStateOf(link)
  if (known?.choice === 'grouped' && known.threadId === thread.threadId && !known.joining
    && await client.offersGroups().catch(() => false)) await saveT3GroupState(db, link, { choice: 'none' })
}

/** What a session takes to its next thread: its group or its opt-out, not what a Computer said about itself. */
export async function carriedT3Group(tx: Prisma.TransactionClient, id: string) {
  const [row] = await tx.$queryRaw<{ state: unknown }[]>`
    SELECT group_state AS state FROM dev_thread_links WHERE id = ${id}::uuid FOR UPDATE`
  const state = DevT3GroupStateSchema.safeParse(row?.state).data
  if (!state || state.choice === 'unavailable') return Prisma.DbNull
  if (state.choice === 'none') return state
  const { choice, threadId, group, project } = state
  return { choice, threadId, group, ...(project ? { project } : {}) }
}

/**
 * T3 Code snoozes a session that joins a group whose sessions are all snoozed. Joining by default must not put a
 * session away or hold back what would wake it.
 */
export async function keepAwake(client: DevT3Client, threadId: string) {
  const { thread } = await client.read(threadId, { limit: 1 }, 50, 4_000)
  if (thread.snoozed) await client.organizeThread(threadId, { action: 'unsnooze' })
}

/** A session nobody has grouped or ungrouped on its Computer yet. Where groups were off, it waits a day. */
export function projectGroupPending(link: Pick<DevThreadLink, 'groupState' | 'organizeState' | 'threadId'>,
  now = Date.now()) {
  const state = t3GroupStateOf(link)
  if (!state) return !DevSessionOrganizeStateSchema.safeParse(link.organizeState).data?.group
  if (state.choice === 'none' || inGroup(state, link.threadId)) return false
  return !state.checkedAt || now - Date.parse(state.checkedAt) >= 86_400_000
}

/** Nessie has seen the thread in this group. */
export const inGroup = (state: DevT3GroupState | undefined, threadId: string | null) =>
  state?.choice === 'grouped' && state.threadId === threadId && !state.joining
