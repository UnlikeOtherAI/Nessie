import type { T3SessionList } from '@nessie/schemas'

/** A renewable feed can be admitted before the computer has published its first snapshot. */
export function resumeT3Lists(previous: T3SessionList[] | undefined, incoming: T3SessionList[]) {
  return incoming.map(list => {
    if (!list.enabled || !list.available || list.serviceOnly) return list
    const old = previous?.find(row => row.executorId === list.executorId)
    if (!old?.snapshot || !old.enabled || !old.available || old.serviceOnly) return list
    if (list.snapshot && (list.snapshot.environmentId !== old.snapshot.environmentId
      || list.snapshotSequence === undefined || old.snapshotSequence === undefined
      || BigInt(list.snapshotSequence) >= BigInt(old.snapshotSequence))) return list
    return { ...list, snapshotSequence: old.snapshotSequence, snapshotRevision: old.snapshotRevision, snapshot: {
      ...old.snapshot, rows: old.snapshot.rows.map(row => ({ ...row, canOrganize: false })),
    } }
  })
}
