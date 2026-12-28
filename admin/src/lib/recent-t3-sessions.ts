import type {
  T3LocalProjectIcon,
  T3LocalProjectIconColor,
  T3SessionRow,
  T3LocalThreadSection,
  T3LocalThreadStatus,
  T3SessionList,
} from '@nessie/schemas'

export const localThreadUrl = (environmentId: string, threadId: string) =>
  'https://app.t3.codes/threads/' + encodeURIComponent(environmentId) + '/'
  + encodeURIComponent(threadId).replaceAll('.', '%2E')

export type T3DisplaySession = T3SessionRow & {
  executorId: string
  environmentId: string
  machine: string
  url: string
  section: T3LocalThreadSection
  status: T3LocalThreadStatus
  activityAt: string
}

export type T3PartitionedSessions = {
  /** Pinned first, then active threads — matches T3 mobile's top unlabelled section. */
  active: T3DisplaySession[]
  working: T3DisplaySession[]
  snoozed: T3DisplaySession[]
  settled: T3DisplaySession[]
  archived: T3DisplaySession[]
  all: T3DisplaySession[]
}

const ts = (iso: string | null | undefined): number => {
  if (!iso) return 0
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : 0
}

export const resolveSection = (row: T3SessionRow, nowMs: number): T3LocalThreadSection => {
  if (row.archived || row.archivedAt || row.section === 'archived') return 'archived'
  if (ts(row.snoozedUntil) > nowMs) return 'snoozed'
  if (row.settled ?? (Boolean(row.settledAt) || row.section === 'settled')) return 'settled'
  if (row.pinned ?? (Boolean(row.pinnedAt) || row.section === 'pinned')) return 'pinned'
  return row.running || row.section === 'working' || row.status === 'working' || row.status === 'preparing'
    || row.status === 'waiting' ? 'working' : 'active'
}

const resolveStatus = (row: T3SessionRow): T3LocalThreadStatus =>
  row.status ?? (row.running ? 'working' : 'ready')

/** Deduplicated local T3 sessions across the reader's computers, newest first. */
export const collectT3Sessions = (lists: readonly T3SessionList[], nowMs = Date.now()): T3DisplaySession[] => {
  const combined: T3DisplaySession[] = lists.flatMap(list =>
    list.enabled && !list.serviceOnly && list.snapshot
      ? list.snapshot.rows.map(row => ({
          ...row,
          executorId: list.executorId,
          environmentId: list.snapshot!.environmentId,
          machine: list.label,
          url: localThreadUrl(list.snapshot!.environmentId, row.id),
          section: resolveSection(row, nowMs),
          status: resolveStatus(row),
          activityAt: row.activityAt ?? row.updatedAt,
        }))
      : [],
  )
  combined.sort((left, right) =>
    ts(right.updatedAt) - ts(left.updatedAt) || left.url.localeCompare(right.url),
  )
  const seen = new Set<string>()
  return combined.filter(row => {
    if (seen.has(row.url)) return false
    seen.add(row.url)
    return true
  })
}

export const compareActive = (left: T3DisplaySession, right: T3DisplaySession): number => {
  const order: Partial<Record<T3LocalThreadSection, number>> = { pinned: 0, active: 1, working: 2 }
  const orderDiff = (order[left.section] ?? 3) - (order[right.section] ?? 3)
  if (orderDiff) return orderDiff
  if (left.section === 'pinned' && right.section === 'pinned') {
    const diff = ts(right.pinnedAt) - ts(left.pinnedAt)
    if (diff) return diff
  }
  const leftKey = left.activeOrderKey ?? null
  const rightKey = right.activeOrderKey ?? null
  if (leftKey !== rightKey) {
    if (leftKey && !rightKey) return -1
    if (!leftKey && rightKey) return 1
    if (leftKey && rightKey) return leftKey < rightKey ? -1 : 1
  }
  return ts(right.activityAt) - ts(left.activityAt)
    || ts(right.updatedAt) - ts(left.updatedAt)
    || left.url.localeCompare(right.url)
}

const compareSettled = (left: T3DisplaySession, right: T3DisplaySession): number =>
  ts(right.settledAt ?? right.activityAt) - ts(left.settledAt ?? left.activityAt)
  || left.id.localeCompare(right.id)

/** Partitions local T3 sessions into T3 mobile's exact shelves and ordering. */
export const partitionT3Sessions = (
  lists: readonly T3SessionList[],
  nowMs = Date.now(),
): T3PartitionedSessions => {
  const all = collectT3Sessions(lists, nowMs)
  const active: T3DisplaySession[] = []
  const working: T3DisplaySession[] = []
  const snoozed: T3DisplaySession[] = []
  const settled: T3DisplaySession[] = []
  const archived: T3DisplaySession[] = []
  for (const row of all) {
    if (row.section === 'archived') archived.push(row)
    else if (row.section === 'working') working.push(row)
    else if (row.section === 'snoozed') snoozed.push(row)
    else if (row.section === 'settled') settled.push(row)
    else active.push(row)
  }
  active.sort(compareActive)
  working.sort((left, right) => ts(right.activityAt) - ts(left.activityAt) || left.id.localeCompare(right.id))
  snoozed.sort((left, right) => ts(left.snoozedUntil) - ts(right.snoozedUntil) || left.id.localeCompare(right.id))
  settled.sort(compareSettled)
  archived.sort((left, right) => ts(right.archivedAt ?? right.updatedAt) - ts(left.archivedAt ?? left.updatedAt)
    || left.url.localeCompare(right.url))
  return { active, working, snoozed, settled, archived, all }
}

/** Why there is no row to show, most useful reason first. */
export const t3EmptyReason = (lists: readonly T3SessionList[]) => {
  const on = lists.filter(list => list.enabled && !list.serviceOnly)
  if (!on.length) return lists.some(list => list.enabled) ? 'serviceOnly' as const : 'off' as const
  if (on.some(list => !list.available)) return 'paused' as const
  return on.some(list => !list.snapshot) ? 'waiting' as const : 'empty' as const
}

export const t3IncompleteHosts = (lists: readonly T3SessionList[]) =>
  lists.filter(list => list.enabled && !list.serviceOnly && (!list.available || !list.snapshot))

export const recentT3Sessions = (lists: readonly T3SessionList[], limit = 10) =>
  collectT3Sessions(lists).slice(0, limit)

/** Compact T3 mobile relative time label: `1m`, `18m`, `3h`, `22h`, `2d`, `4d`. */
export const formatT3RelativeTime = (iso: string | null | undefined, nowMs = Date.now()): string => {
  const at = ts(iso)
  if (!at) return ''
  const seconds = Math.max(0, Math.floor((nowMs - at) / 1000))
  if (seconds < 60) return 'now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${weeks}w`
  const months = Math.floor(days / 30)
  return `${Math.max(1, months)}mo`
}

/** Compact working duration label: `1m`, `6m`, `1h 2m`. */
export const formatT3WorkingDuration = (startedAt: string | null | undefined, nowMs = Date.now()): string => {
  const at = ts(startedAt)
  if (!at) return ''
  const seconds = Math.max(0, Math.floor((nowMs - at) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rem = minutes % 60
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`
}

export type { T3LocalProjectIcon, T3LocalProjectIconColor, T3LocalThreadSection, T3LocalThreadStatus }
