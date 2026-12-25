import { number, recentTime, record, records, string as text, type ChatRecord } from '../conversation-model'
import { devText, devWord, hasDevText } from './devStrings'

// What Dev's states are called and coloured, and what a machine's settings may
// hold, in one place: the Work list, a ticket's screen and the Machines screens
// cannot say them two ways. The same rules are DevShared.swift and
// DevSettings.swift on iOS.

export type DevTone = 'muted' | 'info' | 'warning' | 'accent' | 'danger' | 'success' | 'outline'
type Palette = Record<string, string>

export const stageTone = (stage: string): DevTone =>
  stage === 'working' ? 'info' : stage === 'needs_you' ? 'warning'
    : stage === 'review' || stage === 'merge_checks' ? 'accent'
      : stage === 'blocked' ? 'danger' : stage === 'done' ? 'success' : 'muted'

export const sessionTone = (state: string): DevTone =>
  state === 'starting' || state === 'working' ? 'info' : state === 'waiting' ? 'warning'
    : state === 'failed' ? 'danger' : state === 'unknown' ? 'outline' : 'muted'

/** Why a ticket is in its stage; null when the server gave no reason or one with no words. */
export const stageReason = (palette: Palette, item: ChatRecord): string | null => {
  const key = 'stageReason.' + text(item.stageReason)
  return text(item.stageReason) && hasDevText(key) ? devText(palette, key) : null
}

/** A session's state, or what it waits on a person for when it waits. */
export const sessionLabel = (palette: Palette, session: ChatRecord): string => {
  const waiting = text(record(session.waiting).kind)
  return waiting ? devWord(palette, 'sessionWaiting', waiting) : devWord(palette, 'sessionState', text(session.state))
}

export const pullText = (palette: Palette, pull: ChatRecord): string => {
  if (text(pull.state) !== 'open') return devWord(palette, 'pull', text(pull.state))
  return text(pull.checks) ? devWord(palette, 'pull.checks', text(pull.checks)) : devText(palette, 'pull.open')
}

/** A ticket's own key, or null where the team's tickets have no keys and the server sent its id. */
export const ticketKey = (ticket: ChatRecord): string | null =>
  !text(ticket.key) || ticket.key === ticket.taskId ? null : text(ticket.key)

/** The machines a ticket's sessions run on, each named once. */
export const sessionMachines = (sessions: ChatRecord[]): string[] =>
  [...new Set(sessions.map(session => text(record(session.machine).label)).filter(Boolean))]

/** A helper started by another session sits under it, one step in. */
export const orderedSessions = (sessions: ChatRecord[]): Array<{ session: ChatRecord; child: boolean }> => {
  const ids = new Set(sessions.map(session => text(session.id)))
  const roots = sessions.filter(session => !text(session.parentId) || !ids.has(text(session.parentId)))
  return roots.flatMap(root => [
    { session: root, child: false },
    ...sessions.filter(session => text(session.parentId) === text(root.id)).map(session => ({ session, child: true })),
  ])
}

const changeTime = (at: string, language: string | undefined): string => {
  const date = new Date(at)
  const format: Intl.DateTimeFormatOptions = { weekday: 'short', hour: '2-digit', minute: '2-digit' }
  try { return new Intl.DateTimeFormat(language, format).format(date) }
  catch { return new Intl.DateTimeFormat(undefined, format).format(date) }
}

const compactNumber = (value: number, language: string | undefined): string => {
  const format: Intl.NumberFormatOptions = { notation: 'compact', maximumFractionDigits: 1 }
  try { return new Intl.NumberFormat(language, format).format(value) }
  catch { return value.toLocaleString() }
}

/** One usage row in words: its model and effort, its runs, then its tokens. A count nobody reported says so. */
export const usageText = (palette: Palette, row: ChatRecord): { title: string; runs: string; tokens: string } => {
  const t = (key: string, amount: string) => devText(palette, 'ticket.usage.' + key, { amount })
  const amount = (value: unknown) => {
    if (typeof value !== 'number') return devText(palette, 'ticket.usage.notReported')
    const compact = compactNumber(value, palette.language)
    return number(row.incompleteRuns) > 0 ? t('atLeast', compact) : compact
  }
  const some = (key: string, value: unknown) => number(value) > 0 ? t(key, String(number(value))) : null
  const models = Array.isArray(row.models) ? row.models.map(text).join(', ') : ''
  return {
    title: [models || devText(palette, 'ticket.usage.unknownModel'), text(row.effort)].filter(Boolean).join(' · '),
    runs: [devWord(palette, 'sessionRole', text(row.role)), some('runs', row.runs), some('failed', row.failedRuns),
      some('restarts', row.restarts)].filter(Boolean).join(' · '),
    tokens: [t('line.input', amount(row.inputTokens)), t('line.cached', amount(row.cacheReadTokens)),
      t('line.output', amount(row.outputTokens))].join(' · '),
  }
}

export const dateTime = (at: unknown, language: string | undefined): string => {
  const parsed = Date.parse(text(at))
  if (!Number.isFinite(parsed)) return ''
  const format: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
  try { return new Intl.DateTimeFormat(language, format).format(parsed) }
  catch { return new Date(parsed).toLocaleString() }
}

/** Why a machine cannot take a use now and until when; `open` when it can. */
export const availabilityText = (palette: Palette, now: ChatRecord, open: string): string => {
  if (now.available === true || now.eligible === true) return open
  return [
    text(now.reason) ? devWord(palette, 'admission', text(now.reason)) : devText(palette, 'placement.notFree'),
    text(now.changesAt)
      ? devText(palette, 'placement.until', { time: changeTime(text(now.changesAt), palette.language) }) : null,
  ].filter(Boolean).join(' · ')
}

export const inUseText = (palette: Palette, sessions: unknown): string => devText(palette, 'machines.inUse', {
  running: String(number(record(sessions).running)), limit: String(number(record(sessions).limit)),
})

export const loadText = (palette: Palette, machine: ChatRecord): string => {
  const load = record(machine.load)
  const parts: string[] = []
  if (typeof load.cpu === 'number') parts.push(devText(palette, 'machines.cpu', { percent: String(Math.round(load.cpu)) }))
  if (typeof load.memoryUsedBytes === 'number' && typeof load.memoryTotalBytes === 'number' && load.memoryTotalBytes > 0) {
    parts.push(devText(palette, 'machines.memory', {
      percent: String(Math.round(100 * load.memoryUsedBytes / load.memoryTotalBytes)),
    }))
  }
  return parts.length ? parts.join(' · ') : devText(palette, 'machines.noReading')
}

export const machineGroup = (machine: ChatRecord): 'team' | 'own' | 'shared' =>
  record(machine.settings).kind === 'team' ? 'team' : record(machine.viewer).owns === true ? 'own' : 'shared'

// ─── A machine's settings ────────────────────────────────────────────────

export const WEEK_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type WeekDay = typeof WEEK_DAYS[number]
export type DayHours = { start: string; end: string }
export type WeekHours = { timeZone: string; days: Record<WeekDay, DayHours | null> }
export type HoursMode = 'any' | 'within' | 'outside'
/** One use of a machine: on or off, and when. `week` is null when the mode is `any`. */
export type UseSetting = { enabled: boolean; mode: HoursMode; week: WeekHours | null }
export type DevSettings = {
  kind: string; sessions: UseSetting; builds: UseSetting; maxSessions: number; lendToTeam: boolean
}
export const MAX_SESSIONS_LIMIT = 64

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const parseWeek = (value: unknown): WeekHours => {
  const days = record(record(value).days)
  return {
    timeZone: text(record(value).timeZone),
    days: Object.fromEntries(WEEK_DAYS.map(day => {
      const hours = days[day] === null || days[day] === undefined ? null : record(days[day])
      return [day, hours ? { start: text(hours.start), end: text(hours.end) } : null]
    })) as Record<WeekDay, DayHours | null>,
  }
}

const parseUse = (value: unknown): UseSetting => {
  const hours = record(value).hours
  const mode = text(record(hours).mode)
  return hours === null || hours === undefined
    ? { enabled: record(value).enabled === true, mode: 'any', week: null }
    : { enabled: record(value).enabled === true, mode: mode === 'outside' ? 'outside' : 'within',
      week: parseWeek(record(hours).hours) }
}

export const parseSettings = (value: unknown): DevSettings => ({
  kind: text(record(value).kind),
  sessions: parseUse(record(value).sessions),
  builds: parseUse(record(value).builds),
  maxSessions: number(record(value).maxSessions),
  lendToTeam: record(value).lendToTeam === true,
})

/** Monday to Friday, 09:00 to 17:00, in this device's zone: what a new schedule starts with. */
export const defaultWeek = (timeZone: string): WeekHours => ({
  timeZone,
  days: Object.fromEntries(WEEK_DAYS.map((day, index) =>
    [day, index < 5 ? { start: '09:00', end: '17:00' } : null])) as Record<WeekDay, DayHours | null>,
})

/** The server takes a schedule with at least one day, each a time ending after it starts. */
export const weekValid = (week: WeekHours): boolean => {
  const set = WEEK_DAYS.map(day => week.days[day]).filter((hours): hours is DayHours => hours !== null)
  return set.length > 0 && Boolean(week.timeZone)
    && set.every(hours => TIME.test(hours.start) && TIME.test(hours.end) && hours.start < hours.end)
}

export const usageValid = (use: UseSetting): boolean => use.mode === 'any' || (use.week !== null && weekValid(use.week))

export const settingsValid = (settings: DevSettings): boolean =>
  usageValid(settings.sessions) && usageValid(settings.builds)
  && Number.isInteger(settings.maxSessions) && settings.maxSessions >= 1 && settings.maxSessions <= MAX_SESSIONS_LIMIT

/** What the server stores for one use. */
export const usageJson = (use: UseSetting): { enabled: boolean; hours: { mode: string; hours: WeekHours } | null } => ({
  enabled: use.enabled,
  hours: use.mode === 'any' || !use.week ? null : { mode: use.mode, hours: use.week },
})

/** One hour from now, or tomorrow at 08:00 on this device's clock. */
export const pauseUntil = (choice: 'hour' | 'tomorrow', now = new Date()): string => {
  const at = new Date(now)
  if (choice === 'hour') at.setHours(at.getHours() + 1)
  else { at.setDate(at.getDate() + 1); at.setHours(8, 0, 0, 0) }
  return at.toISOString()
}

/** That a pause is on, who started it and until when. */
export const pauseText = (palette: Palette, pause: ChatRecord): string => {
  const name = text(record(pause.by).name)
  const until = text(pause.until)
  return devText(palette, 'pauseAll.' + (name ? 'by' : 'on') + (until ? 'Until' : 'Open'), {
    name, time: dateTime(until, palette.language),
  }) + ' ' + devText(palette, 'pauseAll.kept')
}

export { record, records, text, number, recentTime, type ChatRecord }
