import type { T3SessionList, T3SessionRow } from '@nessie/schemas'

type Snapshot = NonNullable<T3SessionList['snapshot']>

/**
 * A late answer must not replace a newer list. A restarted feed counts from one again, so the
 * computer's own clock decides; a list that carries no time is taken as it comes.
 */
const isOlder = (incoming: T3SessionList, saved: T3SessionList) => {
  const next = Date.parse(incoming.snapshot?.observedAt ?? ''), last = Date.parse(saved.snapshot?.observedAt ?? '')
  return incoming.snapshot?.environmentId === saved.snapshot?.environmentId && next < last
    && incoming.snapshotSequence !== undefined && saved.snapshotSequence !== undefined
    && BigInt(incoming.snapshotSequence) < BigInt(saved.snapshotSequence)
}

/** Nobody can say a computer that is not answering is still working. */
const settled = (row: T3SessionRow): T3SessionRow => ({
  ...row, running: false, workingStartedAt: null,
  ...(row.section === 'working' ? { section: 'active' as const } : null),
  ...(row.status && ['working', 'preparing', 'waiting'].includes(row.status) ? { status: 'ready' as const } : null),
})

const readOnly = (snapshot: Snapshot, online: boolean): Snapshot => ({
  ...snapshot, rows: snapshot.rows.map(row => ({ ...(online ? row : settled(row)), canOrganize: false })),
})

/** A failed list refresh gives us the same authority as a saved copy. */
export const displayT3Lists = (lists: T3SessionList[]): T3SessionList[] => lists.map(list => ({
  ...list, snapshot: list.snapshot && readOnly(list.snapshot, list.available),
}))

/**
 * The last known sessions stay on screen until the computer reports again, as in T3 Code. Turning the
 * list off, or losing the computer, takes them away at once.
 */
export function resumeT3Lists(previous: T3SessionList[] | undefined, incoming: T3SessionList[]) {
  return incoming.map(list => {
    if (!list.enabled || list.serviceOnly) return list
    const saved = previous?.find(row => row.executorId === list.executorId)
    if (!saved?.snapshot || !saved.enabled || saved.serviceOnly) return list
    if (list.snapshot && !isOlder(list, saved)) return list
    return { ...list, snapshotSequence: saved.snapshotSequence, snapshotRevision: saved.snapshotRevision,
      snapshot: readOnly(saved.snapshot, list.available) }
  })
}
