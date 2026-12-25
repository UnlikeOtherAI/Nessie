import type { T3SessionList, T3ThreadGroup, T3ThreadOrganize } from '@nessie/schemas/dev-machines'
import { formatLocalWake, t3SnoozeChoices } from '../../../../../admin/src/lib/local-datetime'
import {
  formatT3RelativeTime, formatT3WorkingDuration, partitionT3Sessions, t3EmptyReason,
  type T3DisplaySession, type T3PartitionedSessions,
} from '../../../../../admin/src/lib/recent-t3-sessions'
import { knownT3ThreadGroups, t3NeedsYou, t3OpenGroups } from '../../../../../admin/src/lib/t3-thread-groups'
import { counted, fill } from '../copy'
import type { MenuIcon } from '../menu-icons'
import {
  actCommand, menuFold, menuRow, openCommand, type MenuAction, type MenuEntry, type MenuInput, type MenuWrite,
} from '../menu-model'
import { fieldsOf, rowsOf, textOf } from '../read'

/** The rest of the settled sessions are on Work; a menu is for finding the recent ones. */
const SETTLED_PREVIEW = 15

/** Every computer's last T3 list, keeping only what has the shape the web's partition reads. */
export const t3ListsIn = (value: unknown): T3SessionList[] => rowsOf(fieldsOf(value).items).flatMap(list => {
  if (!textOf(list.executorId)) return []
  const snapshot = fieldsOf(list.snapshot)
  const rows = rowsOf(snapshot.rows).filter(row => textOf(row.id) && textOf(row.updatedAt))
  return [{
    ...list, label: textOf(list.label),
    snapshot: list.snapshot ? { ...snapshot, environmentId: textOf(snapshot.environmentId), rows } : null,
  } as unknown as T3SessionList]
})

const keyOf = (session: T3DisplaySession): string => `${session.executorId}/${session.id}`

const accessories = (session: T3DisplaySession, slim: boolean, input: MenuInput, now: number) => {
  const words = input.copy.dev.t3
  if (session.snoozedUntil && Date.parse(session.snoozedUntil) > now) {
    const until = fill(words.until, { when: formatLocalWake(session.snoozedUntil, input.locale, now) })
    return [{ label: until, text: until }]
  }
  if (slim || session.status === 'ready') {
    const time = formatT3RelativeTime(session.activityAt, now)
    return time ? [{ label: time, text: time }] : []
  }
  const status = (words.status as Readonly<Record<string, string>>)[session.status] ?? ''
  const worked = session.status === 'working' ? formatT3WorkingDuration(session.workingStartedAt, now) : ''
  const label = [status, worked].filter(Boolean).join(' ')
  if (!label) return []
  return [t3NeedsYou(session) || session.status === 'failed' || session.status === 'limited'
    ? { icon: 'circleAlert', label, text: label, warning: true } : { label, text: label }]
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
  if (session.archived || session.archivedAt) return [item(words.restore, { action: 'unarchive' }, 'refresh')]
  const isSnoozed = Boolean(session.snoozedUntil && Date.parse(session.snoozedUntil) > now)
  const isSettled = session.settled ?? Boolean(session.settledAt)
  const working = Boolean(session.running) || session.section === 'working'
  const blocked = session.ticketHold ? fill(words.blockedTicket, { ticket: session.ticketHold.key })
    : working ? words.blockedWorking : undefined
  const actions: MenuAction[] = []
  if (!isSettled) {
    if (isSnoozed) actions.push(item(words.wake, { action: 'unsnooze' }, 'clock'))
    else actions.push(session.pinned ? item(words.unpin, { action: 'unpin' }, 'pinOff')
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

type Drawing = { input: MenuInput; groups: readonly T3ThreadGroup[]; now: number }

const sessionRow = (
  session: T3DisplaySession, { input, groups, now }: Drawing,
  { inGroup = false, slim = false, depth = 1 } = {},
): MenuEntry => {
  const words = input.copy.dev
  const actions = rowActions(session, groups, input, now)
  return {
    ...menuRow(`dev-t3-${keyOf(session)}`, session.title || words.untitled,
      `/dev/t3/${session.executorId}/${session.id}`, {
        icon: 'code', depth, accessories: accessories(session, slim, input, now),
        hint: [session.machine, inGroup ? '' : session.group?.name, session.section === 'pinned' ? words.t3.pinned : '']
          .filter(Boolean).join(' · '),
      }),
    ...(actions.length ? { context: actions } : {}),
  }
}

const waitingIn = (rows: readonly T3DisplaySession[], input: MenuInput) => {
  const value = rows.filter(t3NeedsYou).length
  return { value, label: counted(input.copy.dev.t3.needsYou, value, input.locale) }
}

type FoldOptions = { inGroup?: boolean; slim?: boolean; preview?: number; startsOpen?: boolean }

const shelf = (
  id: string, title: string, rows: readonly T3DisplaySession[], drawing: Drawing,
  { inGroup = false, slim = false, preview = rows.length, startsOpen = false }: FoldOptions = {},
): MenuEntry[] => rows.length ? menuFold({
  id, title, startsOpen, kind: 'fold', depth: 1, count: { value: rows.length, label: String(rows.length) },
  badge: waitingIn(rows, drawing.input),
  rows: rows.slice(0, preview).map(row => sessionRow(row, drawing, { inGroup, slim, depth: 2 })),
}, drawing.input) : []

const shelves = (sessions: T3PartitionedSessions, drawing: Drawing): MenuEntry[] => {
  const words = drawing.input.copy.dev.t3
  const open = t3OpenGroups(sessions, drawing.input.locale)
  return [
    ...(open.sections.length ? [
      ...open.sections.flatMap(section => shelf(`dev-t3-group-${section.key}`, section.group.name, section.rows,
        drawing, { inGroup: true, startsOpen: true })),
      ...shelf('dev-t3-group-none', words.organize.noGroup, open.loose, drawing, { startsOpen: true }),
    ] : [
      ...sessions.active.map(row => sessionRow(row, drawing)),
      ...shelf('dev-t3-working', words.working, sessions.working, drawing, { startsOpen: true }),
    ]),
    ...shelf('dev-t3-snoozed', words.snoozed, sessions.snoozed, drawing),
    ...shelf('dev-t3-settled', words.settled, sessions.settled, drawing, { preview: SETTLED_PREVIEW, slim: true }),
  ]
}

/** Dev's one section of T3 Code sessions, in T3's own order. It starts folded. */
export const t3Section = (lists: readonly T3SessionList[], input: MenuInput): MenuEntry[] => {
  if (!lists.length) return []
  const now = Date.now()
  const sessions = partitionT3Sessions(lists, now)
  const groups = knownT3ThreadGroups(sessions.all, input.locale)
  const open = [...sessions.active, ...sessions.working]
  const hasRows = sessions.all.some(row => row.section !== 'archived')
  const words = input.copy.dev.t3
  const reason = hasRows ? 'empty' : t3EmptyReason(lists)
  const note: MenuEntry = {
    id: 'dev-t3-empty', kind: 'note', depth: 1, title: words[reason],
    commands: reason === 'empty' ? []
      : [{ id: openCommand('/dev/machines'), label: input.copy.dev.machines, role: 'select', disabled: false }],
  }
  return menuFold({
    id: 'dev-t3', title: input.copy.dev.t3Sessions, startsOpen: false,
    count: { value: open.length, label: String(open.length) }, badge: waitingIn(open, input),
    rows: hasRows ? shelves(sessions, { input, groups, now }) : [note],
  }, input)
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
