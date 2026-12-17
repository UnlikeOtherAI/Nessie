import type { T3ThreadGroup } from '@nessie/schemas'
import { compareActive, type T3DisplaySession, type T3PartitionedSessions } from './recent-t3-sessions'

export const foldGroupName = (value: string) => value.trim().toLowerCase()
type Group = Omit<T3ThreadGroup, 'id'> & { id?: string }
type Member = { group?: Group | null; updatedAt: string }
const getKey = (group: Group) => group.id ? 'id:' + group.id : 'name:' + foldGroupName(group.name)

export function joinT3ThreadGroups<T extends Member>(rows: readonly T[]) {
  const idKeys = new Map<string, Set<string>>()
  for (const { group } of rows) {
    if (!group?.id) continue
    const name = foldGroupName(group.name)
    const keys = idKeys.get(name) ?? new Set<string>()
    keys.add(getKey(group))
    idKeys.set(name, keys)
  }
  const joined = new Map<string, { group: Group; latest: T; rows: T[] }>()
  for (const row of rows) {
    if (!row.group) continue
    const keys = idKeys.get(foldGroupName(row.group.name))
    const key = !row.group.id && keys?.size === 1 ? [...keys][0]! : getKey(row.group)
    const existing = joined.get(key)
    if (!existing) joined.set(key, { group: row.group, latest: row, rows: [row] })
    else {
      existing.rows.push(row)
      if (row.updatedAt > existing.latest.updatedAt) {
        existing.group = { ...row.group, ...(key.startsWith('id:') ? { id: key.slice(3) } : {}) }
        existing.latest = row
      } else if (!existing.group.id && row.group.id) existing.group = { ...existing.group, id: row.group.id }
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
