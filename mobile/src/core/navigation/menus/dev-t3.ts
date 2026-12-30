import type { T3SessionList, T3SessionRow, T3ThreadGroup, T3ThreadOrganize } from '@nessie/schemas/dev-machines'
import { formatLocalWake, t3SnoozeChoices } from '../../../../../admin/src/lib/local-datetime'
import {
  formatT3RelativeTime, formatT3WorkingDuration, partitionT3Sessions, t3EmptyReason,
  type T3DisplaySession, type T3PartitionedSessions,
} from '../../../../../admin/src/lib/recent-t3-sessions'
import { knownT3ThreadGroups, t3NeedsYou, t3OpenGroups } from '../../../../../admin/src/lib/t3-thread-groups'
import { pathnameOf } from '../address'
import { counted, fill, navigationCopy } from '../copy'
import type { MenuIcon } from '../menu-icons'
import {
  actCommand, menuFold, menuRow, openCommand, type MenuAction, type MenuEntry, type MenuInput, type MenuRead,
  type MenuWrite,
} from '../menu-model'
import { fieldsOf, ReadRefusedError, rowsOf, textOf } from '../read'
import { threadFilters } from './dev-t3-filters'

const SHELF_PAGE = 15

/** Every computer's last T3 list, keeping only what has the shape the web's partition reads. */
export const t3ListsIn = (value: unknown): T3SessionList[] => rowsOf(value).flatMap(list => {
  if (!textOf(list.executorId)) return []
  const snapshot = fieldsOf(list.snapshot)
  const rows = rowsOf(snapshot.rows).filter(row => textOf(row.id) && textOf(row.updatedAt))
  return [{
    ...list, label: textOf(list.label),
    snapshot: list.snapshot ? { ...snapshot, environmentId: textOf(snapshot.environmentId), rows } : null,
  } as unknown as T3SessionList]
})

/** The last lists stay while a computer or the server cannot be reached, and go once the server refuses them. */
export const readT3Lists = async (get: MenuRead, previous: T3SessionList[] | undefined): Promise<T3SessionList[]> => {
  try {
    return t3ListsIn(await get('/api/v1/executors/dev/machines/t3-sessions'))
  } catch (error) {
    if (error instanceof ReadRefusedError && [401, 403, 404, 410].includes(error.status)) return []
    if (previous) return previous
    throw error
  }
}

const keyOf = (session: T3DisplaySession): string => `${session.executorId}/${session.id}`
const addressOf = (session: T3DisplaySession): string =>
  `/dev/t3/${encodeURIComponent(session.executorId)}/${encodeURIComponent(session.id)}`

type RowWords = Pick<MenuInput, 'locale' | 'copy'>

const statusLabel = (session: T3DisplaySession, slim: boolean, input: RowWords, now: number) => {
  const words = input.copy.dev.t3
  if (session.snoozedUntil && Date.parse(session.snoozedUntil) > now) {
    const until = fill(words.until, { when: formatLocalWake(session.snoozedUntil, input.locale, now) })
    return [{ icon: 'clock', label: until, text: until }]
  }
  const time = formatT3RelativeTime(session.activityAt, now)
  const age = time ? [{ icon: 'clock', label: time, text: time }] : []
  if (slim || session.status === 'ready') return age
  const status = (words.status as Readonly<Record<string, string>>)[session.status] ?? ''
  const worked = session.status === 'working' ? formatT3WorkingDuration(session.workingStartedAt, now) : ''
  const label = [status, worked].filter(Boolean).join(' ')
  if (!label) return age
  return [t3NeedsYou(session) || session.status === 'failed' || session.status === 'limited'
    ? { icon: 'circleAlert', label, text: label, warning: true } : { label, text: label }, ...age]
}

type Choice = { action: T3ThreadOrganize['action']; until?: string; group?: string }

/** A long-press item's id says which session it is about and what to do: the list sends only the id back. */
const choiceId = (session: T3DisplaySession, choice: Choice): string =>
  actCommand(JSON.stringify([session.executorId, session.id, choice.action, choice.until ?? choice.group ?? '']))

/** What the web's row menu offers on a phone, in its order. */
const rowActions = (
  session: T3DisplaySession, groups: readonly T3ThreadGroup[], input: MenuInput, now: number,
): MenuAction[] => {
  if (!session.canOrganize) return []
  const { organize: words } = input.copy.dev.t3
  const item = (label: string, choice: Choice, icon: MenuIcon, blocked?: string): MenuAction => ({
    id: choiceId(session, choice), label: blocked ? `${label} · ${blocked}` : label, icon,
    disabled: Boolean(blocked),
  })
  if (session.section === 'archived') return [item(words.restore, { action: 'unarchive' }, 'refresh')]
  const isSnoozed = Boolean(session.snoozedUntil && Date.parse(session.snoozedUntil) > now)
  const isSettled = session.section === 'settled'
  const working = Boolean(session.running) || session.section === 'working'
    || ['preparing', 'working', 'waiting'].includes(session.status)
  const blocked = session.ticketHold ? fill(words.blockedTicket, { ticket: session.ticketHold.key })
    : working ? words.blockedWorking : undefined
  const actions: MenuAction[] = []
  if (!isSettled) {
    if (isSnoozed) actions.push(item(words.wake, { action: 'unsnooze' }, 'clock'))
    else actions.push(session.section === 'pinned' ? item(words.unpin, { action: 'unpin' }, 'pinOff')
      : item(words.pin, { action: 'pin' }, 'pin'))
    const times = t3SnoozeChoices(now)
    const time = new Intl.DateTimeFormat(input.locale, { hour: '2-digit', minute: '2-digit' })
      .format(new Date(times.monday))
    const snooze = (label: string, until: string) => item(label, { action: 'snooze', until }, 'clock')
    const label = isSnoozed ? words.changeTime : words.snooze
    actions.push({
      id: `snooze-${keyOf(session)}`, label, icon: 'clock', disabled: false,
      items: [
        snooze(words.snoozeIn3Hours, times.in3Hours),
        ...(times.tomorrow ? [snooze(fill(words.snoozeTomorrow, { time }), times.tomorrow)] : []),
        snooze(fill(words.snoozeMonday, { time }), times.monday),
      ],
    })
  }
  actions.push(isSettled ? item(words.unsettle, { action: 'unsettle' }, 'check')
    : item(words.settle, { action: 'settle' }, 'check', blocked))
  if (session.supportsGroups) {
    const mark = (checked: boolean): MenuIcon => checked ? 'check' : 'layers'
    actions.push({
      id: `group-${keyOf(session)}`, label: words.group, icon: 'layers', disabled: false,
      items: [
        ...groups.map(group => item(group.name, { action: 'group', group: group.id },
          mark(group.id === session.group?.id))),
        item(words.noGroup, { action: 'ungroup' }, mark(!session.group)),
      ],
    })
  } else {
    actions.push(item(words.group, { action: 'ungroup' }, 'layers', session.groupsAvailability === 'disabled'
      ? fill(input.copy.dev.t3.errors.groupsDisabled, { computer: session.machine })
      : fill(words.blockedVersion, { computer: session.machine })))
  }
  if (session.supportsArchive) actions.push(item(words.archive, { action: 'archive' }, 'archive', blocked))
  return actions
}

type Drawing = { input: MenuInput; groups: readonly T3ThreadGroup[]; now: number; searching: boolean }

/** What every session of a T3 group has in common. Its rows leave it out, as T3's do. */
type Shared = { machine: boolean; project: boolean; provider: boolean }

const sharedBy = (rows: readonly T3DisplaySession[]): Shared => {
  const alike = (of: (row: T3DisplaySession) => unknown) => new Set(rows.map(of)).size < 2
  return {
    machine: alike(row => row.executorId),
    project: alike(row => row.projectTitle),
    provider: alike(row => row.provider),
  }
}

const sessionRow = (
  session: T3DisplaySession, { input, groups, now }: Drawing, slim = false, shared?: Shared,
): MenuEntry => {
  const actions = rowActions(session, groups, input, now)
  const row = threadRow(session, input, now, slim, shared)
  return actions.length ? { ...row, context: actions } : row
}

/** The project symbol is the same in Sessions, the computer picker and a link inside a conversation. */
export const t3ProjectMark = (session: T3SessionRow) => {
  const project = session.projectIcon
  const glyph = project?.kind === 'emoji' ? project.emoji :
    project?.kind === 'monogram' ? project.text : session.projectMonogram
  // An emoji keeps its original artwork. Older snapshots can omit the computed monogram colour.
  const color = glyph && project?.kind !== 'emoji' ? project?.color ?? session.projectColor ?? 'auto' : undefined
  return { glyph, color }
}

const threadRow = (
  session: T3DisplaySession, input: RowWords, now: number, slim = false, shared?: Shared,
): MenuEntry => {
  const words = input.copy.dev
  // T3's row in a group says how the session stands, not when it last moved.
  const accessories: NonNullable<MenuEntry['accessories']> = statusLabel(session, slim, input, now)
    .filter(({ icon }) => !shared || icon !== 'clock')
  const { glyph, color } = t3ProjectMark(session)
  if (session.projectTitle && !shared?.project) accessories.push({ icon: 'folder', label: session.projectTitle })
  if (session.section === 'pinned') accessories.push({ icon: 'pin', label: words.t3.pinned })
  if (session.pullRequestCount) accessories.push({
    icon: 'merge', text: String(session.pullRequestCount), label: 'PR × ' + session.pullRequestCount,
  })
  if (session.provider && !shared?.provider) accessories.push({ icon: 'bot', label: session.provider })
  return {
    ...menuRow(`dev-t3-${keyOf(session)}`, session.title || words.untitled, addressOf(session), {
      accessories, depth: shared ? 1 : 0,
      hint: shared ? shared.machine ? '' : session.machine
        : [session.machine, session.group?.name].filter(Boolean).join(' · '),
    }),
    emphasized: t3NeedsYou(session), tone: session.status,
    ...(shared?.project ? {} : { glyph, color }),
  }
}

/** The same rows as Sessions. A picker can only open a session, so it has no swipe or long-press actions. */
export const t3SessionChoices = (machine: unknown, locale: MenuInput['locale'], current: string) => {
  const lists = t3ListsIn([machine])
  const now = Date.now()
  const { active, working, snoozed, settled, archived } = partitionT3Sessions(lists, now)
  const copy = navigationCopy(locale)
  const rows = [...active, ...working, ...snoozed, ...settled, ...archived].map(session => ({
    ...threadRow(session, { copy, locale }, now), selected: addressOf(session) === current,
  }))
  return { rows, empty: copy.dev.t3[t3EmptyReason(lists)], noMatches: copy.dev.t3.noMatches }
}

const waitingIn = (rows: readonly T3DisplaySession[], input: MenuInput) => {
  const value = rows.filter(t3NeedsYou).length
  return { value, label: counted(input.copy.dev.t3.needsYou, value, input.locale) }
}

const heading = (
  id: string, title: string, rows: readonly T3DisplaySession[], { input, searching }: Drawing,
  options: { kind?: 'fold'; startsOpen?: boolean },
): MenuEntry => {
  const count = { value: rows.length, label: String(rows.length) }
  const [entry] = menuFold({ id, title, count, badge: waitingIn(rows, input), rows: [], ...options },
    searching ? { ...input, expanded: () => true } : input)
  return searching ? { ...entry!, commands: [] } : entry!
}

/** The dot T3 puts on a closed group: who needs the person first, then a failure, work, and a finished answer. */
const dotOf = (rows: readonly T3DisplaySession[]): string | undefined => {
  const some = (...statuses: string[]) => rows.some(({ status }) => statuses.includes(status))
  if (rows.some(t3NeedsYou) || some('limited')) return 'attention'
  if (some('failed')) return 'failed'
  return some('preparing', 'working', 'waiting') ? 'working' : some('done') ? 'done' : undefined
}

/** A T3 group as T3 lists it: its heading, then its sessions one step in. */
const groupRows = (
  { key, group, rows }: ReturnType<typeof t3OpenGroups>['sections'][number], drawing: Drawing,
): MenuEntry[] => {
  const head = heading('dev-t3-group-' + key, group.name, rows, drawing, { kind: 'fold', startsOpen: true })
  const shared = sharedBy(rows)
  const current = pathnameOf(drawing.input.current ?? '')
  // Folding a project tidies the list. It never puts away the open session, or one that waits for the person.
  const shown = head.expanded ? rows : rows.filter(row => t3NeedsYou(row) || addressOf(row) === current)
  const { icon } = group
  return [{
    ...head,
    ...(head.expanded ? {} : { tone: dotOf(rows) }),
    ...(icon?.kind === 'emoji' ? { glyph: icon.emoji } : {}),
    ...(icon?.kind === 'monogram' ? { glyph: icon.text, color: icon.color } : {}),
  }, ...shown.map(row => sessionRow(row, drawing, false, shared))]
}

const shelf = (
  id: string, title: string, rows: readonly T3DisplaySession[], drawing: Drawing,
  { slim = false, startsOpen = false }: { slim?: boolean; startsOpen?: boolean } = {},
): MenuEntry[] => {
  if (!rows.length) return []
  const { input, searching } = drawing
  const folded = [heading(id, title, rows, drawing, { startsOpen })]
  if (!folded[0]!.expanded) return folded
  const limitKey = 'filter:' + id
  const limit = slim && !searching ? Number(input.filters?.get(limitKey)) || SHELF_PAGE : rows.length
  folded.push(...rows.slice(0, limit).map(row => sessionRow(row, drawing, slim)))
  if (limit < rows.length) {
    const label = input.copy.dev.t3.showMore
    folded.push({ id: id + '-more', kind: 'more', depth: 0, title: label,
      commands: [{ id: limitKey, role: 'more', label, disabled: false }],
      count: String(limit + SHELF_PAGE) })
  }
  return folded
}

const shelves = (sessions: T3PartitionedSessions, drawing: Drawing): MenuEntry[] => {
  const words = drawing.input.copy.dev.t3
  const open = t3OpenGroups(sessions, drawing.input.locale)
  return [
    ...(open.sections.length ? [
      // T3 lists the groups first, and the sessions beside them without a heading.
      ...open.sections.flatMap(section => groupRows(section, drawing)),
      ...open.loose.map(row => sessionRow(row, drawing)),
    ] : [
      ...sessions.active.map(row => sessionRow(row, drawing)),
      ...shelf('dev-t3-working', words.working, sessions.working, drawing),
    ]),
    ...shelf('dev-t3-snoozed', words.snoozed, sessions.snoozed, drawing),
    ...shelf('dev-t3-settled', words.settled, sessions.settled, drawing, {
      slim: true, startsOpen: !sessions.active.length && !sessions.working.length && !sessions.snoozed.length,
    }),
    ...shelf('dev-t3-archived', words.archived, sessions.archived, drawing, { slim: true }),
  ]
}

/** Every open session of the last lists, and the ones that wait for the person: what Dev's menu says beside its row. */
export const t3Waiting = (lists: readonly T3SessionList[], input: MenuInput) => {
  const sessions = partitionT3Sessions(lists, Date.now())
  return waitingIn([...sessions.active, ...sessions.working], input)
}

/** The rows of the Sessions screen. The person's folds and filters stay across refreshes. */
export const t3Entries = (lists: readonly T3SessionList[] | undefined, input: MenuInput): MenuEntry[] => {
  if (!lists) return []
  const now = Date.now()
  const sessions = partitionT3Sessions(lists, now)
  const words = input.copy.dev.t3
  if (!sessions.all.length) {
    const reason = t3EmptyReason(lists)
    return [{
      id: 'dev-t3-empty', kind: 'note', depth: 0, title: words[reason],
      commands: reason === 'empty' ? []
        : [{ id: openCommand('/dev/machines'), label: input.copy.dev.machines, role: 'select', disabled: false }],
    }]
  }
  const { filtered, controls, searching } = threadFilters(sessions, input)
  if (!filtered.all.length) {
    return [controls, { id: 'dev-t3-none', kind: 'note', depth: 0, title: words.noMatches, commands: [] }]
  }
  const groups = knownT3ThreadGroups(sessions.all, input.locale)
  return [controls, ...shelves(filtered, { input, groups, now, searching })]
}

const ERRORS = {
  groups_unsupported: 'groupsUnsupported', groups_disabled: 'groupsDisabled',
  organize_unsupported: 'organizeUnsupported', access_too_low: 'accessTooLow', busy: 'busy', offline: 'offline',
  denied: 'denied', gone: 'gone', refused: 'other', ticket_hold: 'ticketHold', approval: 'approval',
  archived: 'alreadyArchived', group_changed: 'groupChanged', not_sent: 'notSent',
} as const

/** The change a long-press item asks for, and why it was not made, in the reader's words. */
export const t3Write = (command: string, lists: readonly T3SessionList[], input: MenuInput): MenuWrite | null => {
  let parsed: unknown
  try { parsed = JSON.parse(command) } catch { return null }
  if (!Array.isArray(parsed)) return null
  const [executorId, threadId, action, extra] = parsed.map(textOf)
  const sessions = partitionT3Sessions(lists).all
  const session = sessions.find(row => row.executorId === executorId && row.id === threadId)
  if (!session || !action) return null
  const group = knownT3ThreadGroups(sessions, input.locale).find(({ id }) => id === extra)
  if (action === 'group' && !group) return null
  const words = input.copy.dev.t3
  const title = session.title || input.copy.dev.untitled
  return {
    path: `/api/v1/executors/${encodeURIComponent(session.executorId)}/t3-sessions/`
      + `${encodeURIComponent(session.id)}/organize`,
    body: action === 'snooze' ? { action, snoozedUntil: extra } : action === 'group' ? { action, group }
      : { action },
    refusal: (answer, status) => {
      const result = fieldsOf(answer)
      if (result.ok === true) return null
      const code = answer === undefined
        ? [400, 401, 403, 404, 422].includes(status ?? 0) ? 'not_sent' : 'unknown' : textOf(result.code)
      const hold = fieldsOf(result.ticketHold)
      const values = { computer: session.machine, ticket: textOf(hold.key), title }
      if (code === 'unknown') return { title: fill(words.unknownTitle, values), body: words.unknownBody }
      const key = Object.hasOwn(ERRORS, code) ? ERRORS[code as keyof typeof ERRORS] : 'other'
      const body = code === 'working' ? words.organize.blockedWorking : fill(words.errors[key], values)
      const task = textOf(hold.taskId)
      return {
        title: fill(words.errors.title, values), body,
        ...(task ? { address: `/dev/work/${encodeURIComponent(task)}` } : {}),
      }
    },
  }
}
