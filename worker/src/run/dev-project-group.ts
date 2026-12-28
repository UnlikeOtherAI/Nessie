import { createHash } from 'node:crypto'
import { observedT3Group, type DevT3Client } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema, DevT3GroupStateSchema, foldT3ThreadGroupName, T3ThreadGroupNameSchema,
  type DevT3GroupState, type T3ThreadGroup } from '@nessie/schemas'
import type { DevThreadLink, Prisma } from '@prisma/client'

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
  return T3ThreadGroupNameSchema.parse(name)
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
 * that somebody took out of its group stays out. One that moved here takes along the group it had before.
 */
export async function chooseProjectGroup(tx: Prisma.TransactionClient, link: DevThreadLink,
  links: Pick<DevThreadLink, 'groupState'>[], thread: Thread):
  Promise<{ outcome: 'grouped' | 'kept' | 'opted_out'; state: DevT3GroupState
    group: T3ThreadGroup | null; assign: boolean }> {
  const known = t3GroupStateOf(link)
  const carried = known?.choice === 'grouped' && known.threadId !== thread.threadId ? known : null
  const group = carried?.group ?? await projectT3Group(tx, link, [thread.group])
  const at = (own: T3ThreadGroup, project: boolean): DevT3GroupState =>
    ({ choice: 'grouped', threadId: thread.threadId, group: own, ...(project ? { project } : {}) })
  const isProject = !carried || carried.project === true
  if (thread.group) {
    const same = thread.group.id === group.id
    return { outcome: same ? 'grouped' : 'kept', state: at(thread.group, same && isProject),
      group: thread.group, assign: false }
  }
  if (links.some(row => {
    const state = t3GroupStateOf(row)
    return state?.choice === 'none' || state?.choice === 'grouped' && state.threadId === thread.threadId
  })) return { outcome: 'opted_out', state: { choice: 'none' }, group: null, assign: false }
  return { outcome: 'grouped', state: at(group, isProject), group, assign: true }
}

/** `updatedAt` is the time of the T3 thread and orders its polls, so this write must not move it. */
export const saveT3GroupState = (db: Prisma.TransactionClient, link: DevThreadLink, state: DevT3GroupState) =>
  db.devThreadLink.updateMany({ where: { id: link.id, threadId: link.threadId },
    data: { groupState: state, updatedAt: link.updatedAt } })

/** What a session takes along when it moves. Its old thread only shows an opt-out while groups are on there. */
export async function rememberMovedGroup(db: Prisma.TransactionClient, client: DevT3Client, link: DevThreadLink,
  thread: Thread) {
  const observed = observedT3Group(link, thread)
  if (observed) return saveT3GroupState(db, link, observed)
  const known = t3GroupStateOf(link)
  if (known?.choice !== 'grouped' || known.threadId !== thread.threadId) return
  const support = await client.organizeCapabilities().catch(() => undefined)
  if (support?.groups) await saveT3GroupState(db, link, { choice: 'none' })
}

/** A session nobody has grouped, ungrouped or, in the last day, failed to group because the Computer has groups off. */
export function projectGroupPending(link: Pick<DevThreadLink, 'groupState' | 'organizeState'>, now = Date.now()) {
  const state = t3GroupStateOf(link)
  if (state ? state.choice !== 'unavailable' || now - Date.parse(state.checkedAt) < 86_400_000
    : DevSessionOrganizeStateSchema.safeParse(link.organizeState).data?.group) return false
  return true
}
