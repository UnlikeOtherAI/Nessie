import { createHash } from 'node:crypto'
import { applyDevT3Organize, devT3OrganizeError, observedT3Group, saveT3GroupState,
  type DevT3Client } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema, DevT3GroupStateSchema, foldT3ThreadGroupName, T3ThreadGroupNameSchema,
  type DevT3GroupState, type T3ThreadGroup, type T3ThreadOrganize } from '@nessie/schemas'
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
  if (known && 'group' in known) return known.group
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

type Chosen = { outcome: 'grouped' | 'kept' | 'opted_out'; state: DevT3GroupState; input?: T3ThreadOrganize }

/**
 * Decides under the thread lock, with groups confirmed on for this Computer. A session in any group stays there. One
 * that somebody took out of its group stays out. One that moved here takes along the group it had before, which need
 * not be the project's, and that also holds until it is awake there. `input` is what is left to do in T3 Code: join
 * the group, or wake a session that joining it had snoozed.
 */
export async function chooseProjectGroup(tx: Prisma.TransactionClient, link: DevThreadLink,
  links: Pick<DevThreadLink, 'groupState'>[], thread: Thread): Promise<Chosen> {
  const observed = observedT3Group(link, thread)
  const known = t3GroupStateOf(link)
  const { group, project } = known?.choice === 'wanted' || known?.choice === 'grouped' && known.wake ? known
    : { group: await projectT3Group(tx, link, [thread.group]), project: true as const }
  const state: DevT3GroupState = { choice: 'grouped', group, ...(project ? { project } : {}) }
  if (observed?.choice === 'grouped') {
    if (observed.group.id !== group.id) return { outcome: 'kept', state: observed }
    return { outcome: 'grouped', state: { ...state, group: observed.group },
      ...(observed.wake ? { input: { action: 'unsnooze' } } : {}) }
  }
  if (links.some(row => ['none', 'grouped'].includes(t3GroupStateOf(row)?.choice ?? ''))) {
    return { outcome: 'opted_out', state: { choice: 'none' } }
  }
  return { outcome: 'grouped', state, input: { action: 'group', group } }
}

/** Groups are off on this Computer, or closed to Nessie. That passes only when somebody changes it. */
export const groupsUnavailable = (code: string | null) =>
  code !== null && ['groups_disabled', 'groups_unsupported', 'access_too_low'].includes(code)

/** Then what is left to do waits a day. A decision somebody made stays as it is. */
function waiting(known: DevT3GroupState | undefined): DevT3GroupState | undefined {
  const checkedAt = new Date().toISOString()
  if (!known || known.choice === 'unavailable') return { choice: 'unavailable', checkedAt }
  if (known.choice === 'wanted' || known.choice === 'grouped' && known.wake) return { ...known, checkedAt }
}

/**
 * Does that, and saves what is known then. The caller holds the thread lock and has just read the thread, so nothing a
 * slower read still brings is newer. Any other refusal decides nothing, and the next check tries again.
 */
export async function joinProjectGroup(tx: Prisma.TransactionClient, client: DevT3Client, link: DevThreadLink,
  page: Awaited<ReturnType<DevT3Client['read']>>, { state, input }: Chosen) {
  let failure = input ? await applyDevT3Organize(client, input, page, link) : null
  let next: DevT3GroupState | undefined = state
  if (state.choice === 'grouped' && input?.action === 'unsnooze' && failure) next = { ...state, wake: true }
  if (state.choice === 'grouped' && input?.action === 'group') {
    const awake = !page.thread.snoozed
    if (failure === 'unknown') next = { ...state, choice: 'wanted', ...(awake ? { asked: true } : {}) }
    else if (failure) next = undefined
    else if (awake) {
      failure = await keepAwake(client, link.threadId!).then(() => null, error => devT3OrganizeError(error, true))
      if (failure) next = { ...state, wake: true }
    }
  }
  if (groupsUnavailable(failure)) next = waiting(next ?? t3GroupStateOf(link))
  if (next) await tx.$executeRaw`UPDATE dev_thread_links SET group_state = ${JSON.stringify(next)}::jsonb
    WHERE id = ${link.id}::uuid AND thread_id = ${link.threadId}`
  return failure
}

export async function noteGroupsUnavailable(db: Prisma.TransactionClient, link: DevThreadLink) {
  const next = waiting(t3GroupStateOf(link))
  if (next) await saveT3GroupState(db, link, next)
}

/** The last look at the group on the Computer a session leaves. A missing one is an opt-out while groups are on. */
export async function rememberMovedGroup(db: Prisma.TransactionClient, client: DevT3Client, link: DevThreadLink,
  thread: Thread) {
  const observed = observedT3Group(link, thread)
  if (observed) return saveT3GroupState(db, link, observed)
  if (t3GroupStateOf(link)?.choice === 'grouped' && await client.offersGroups().catch(() => false)) {
    await saveT3GroupState(db, link, { choice: 'none' })
  }
}

/** What a session takes to its next thread: its group or its opt-out, not what a Computer said about itself. */
export async function carriedT3Group(tx: Prisma.TransactionClient, id: string) {
  const link = await tx.devThreadLink.findUniqueOrThrow({ where: { id }, select: { groupState: true } })
  const state = t3GroupStateOf(link)
  if (!state || state.choice === 'unavailable') return Prisma.DbNull
  if (state.choice === 'none') return state
  return { choice: 'wanted', group: state.group, ...(state.project ? { project: true } : {}) } satisfies DevT3GroupState
}

/**
 * T3 Code snoozes a session that joins a group whose sessions are all snoozed. Joining by default must not put a
 * session away or hold back what would wake it.
 */
export async function keepAwake(client: DevT3Client, threadId: string) {
  const { thread } = await client.read(threadId, { limit: 1 }, 50, 4_000)
  if (thread.snoozed) await client.organizeThread(threadId, { action: 'unsnooze' })
}

/** A session nobody has grouped or ungrouped on its Computer yet, or that joining its group left asleep. */
export function projectGroupPending(link: Pick<DevThreadLink, 'groupState' | 'organizeState'>, now = Date.now()) {
  const state = t3GroupStateOf(link)
  if (!state) return !DevSessionOrganizeStateSchema.safeParse(link.organizeState).data?.group
  if (state.choice === 'none' || state.choice === 'grouped' && !state.wake) return false
  return !state.checkedAt || now - Date.parse(state.checkedAt) >= 86_400_000
}
