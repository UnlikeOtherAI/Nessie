import type { T3ThreadGroup } from '@nessie/schemas/dev-machines'
import { compareActive, type T3DisplaySession, type T3PartitionedSessions } from './recent-t3-sessions'

/** Matches `foldT3ThreadGroupName` in `@nessie/executor-protocol/t3-local-sessions` without loading protocol schemas. */
export const foldGroupName = (name: string): string => name.trim().normalize('NFC').toLowerCase()
type Group = Omit<T3ThreadGroup, 'id'> & { id?: string }
type Member = { group?: Group | null; updatedAt: string }
const getKey = (group: Group) => group.id ? 'id:' + group.id : 'name:' + foldGroupName(group.name)

export function joinT3ThreadGroups<T extends Member>(rows: readonly T[]) {
  const joined = new Map<string, { group: Group; latest: T; rows: T[] }>()
  for (const row of rows) {
    if (!row.group) continue
    const key = getKey(row.group)
    const existing = joined.get(key)
    if (!existing) joined.set(key, { group: row.group, latest: row, rows: [row] })
    else {
      existing.rows.push(row)
      if (row.updatedAt > existing.latest.updatedAt) {
        existing.group = row.group
        existing.latest = row
      }
    }
  }
  return joined
}

export const t3NeedsYou = (row: Pick<T3DisplaySession, 'status'>) =>
  ['approval', 'input', 'action', 'request'].includes(row.status)

export function t3OpenGroups(partition: T3PartitionedSessions, locale: string) {
  const open = [...partition.active, ...partition.working]
  const joined = joinT3ThreadGroups(partition.all)
  const sections = [...joined.entries()].flatMap(([key, entry]) => {
    const rows = entry.rows.filter(row => ['active', 'pinned', 'working'].includes(row.section)).sort(compareActive)
    return rows.length ? [{ key, group: entry.group, rows, attention: rows.filter(t3NeedsYou).length }] : []
  })
  sections.sort((left, right) => Number(right.attention > 0) - Number(left.attention > 0)
    || left.group.name.localeCompare(right.group.name, locale) || left.key.localeCompare(right.key))
  return { sections, loose: open.filter(row => !row.group).sort(compareActive) }
}

export function knownT3ThreadGroups(rows: readonly T3DisplaySession[], locale: string): T3ThreadGroup[] {
  return [...joinT3ThreadGroups(rows).values()].flatMap(({ group }) => group.id ? [{ ...group, id: group.id }] : [])
    .sort((left, right) => left.name.localeCompare(right.name, locale) || left.id.localeCompare(right.id))
}
