import type { TableHistoryEntry, TableRow } from '@nessie/schemas'

// What a live change shows: the cells that changed flash once, and while an
// agent's writes are arriving a line names it above the grid. The event
// itself carries no content; these read only what the refetch brought back.
// docs/plans/2026-11-17-team-databases/interface.md → "Live changes"

/** How long after the last change the agent line stays. */
export const AGENT_LINE_MS = 20_000
/** How long after a change arrives a refetch still counts as that change, for the flash. */
export const FLASH_WINDOW_MS = 10_000
/** How long a changed cell stays lit. */
export const FLASH_MS = 1_200

/** One cell, as the grid names it: the row's id and the column's key. */
export const cellKey = (rowId: string, columnKey: string): string => `${rowId}\u0000${columnKey}`

/** The cells of rows on screen both times whose value moved on; a row new to the screen does not flash. */
export const changedCells = (before: readonly TableRow[], after: readonly TableRow[]): Set<string> => {
  const previous = new Map(before.map((row) => [row.id, row]))
  const changed = new Set<string>()
  for (const row of after) {
    const was = previous.get(row.id)
    if (!was || was.version === row.version) continue
    const keys = new Set([...Object.keys(was.values), ...Object.keys(row.values)])
    for (const key of keys) {
      if ((was.values[key] ?? null) !== (row.values[key] ?? null)) changed.add(cellKey(row.id, key))
    }
  }
  return changed
}

/**
 * The agent the line names: the latest change's actor when it is an agent,
 * that change is the one just heard (or later), and it arrived within the
 * last 20 seconds. A person's own writes never show it.
 */
export const updatingAgent = (input: {
  latest: TableHistoryEntry | undefined
  heard: { seq: number; at: number } | null
  now: number
}): string | null => {
  const { heard, latest, now } = input
  if (!heard || !latest || latest.seq < heard.seq || now - heard.at > AGENT_LINE_MS) return null
  if (latest.actor.kind !== 'agent') return null
  return latest.actor.name?.trim() || null
}

/** Whether a refetch that changed rows is the live change just heard, rather than the person's own. */
export const flashes = (heardAt: number | null, now: number): boolean =>
  heardAt !== null && now - heardAt <= FLASH_WINDOW_MS
