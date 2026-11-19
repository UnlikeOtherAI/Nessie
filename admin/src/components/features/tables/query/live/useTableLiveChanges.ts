import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { TableRow } from '@nessie/schemas'
import { subscribeAgentActivity } from '../../../../../facades/agents/activity-socket'
import { useAuthSession } from '../../../../../providers/auth-session-context'
import { tableKeys, useTableHistory } from '../../api'
import { AGENT_LINE_MS, changedCells, FLASH_MS, flashes, updatingAgent } from './live-changes'

// `table.changed` for the open table: the rows on screen are read again (not
// for this tab's own write, which the grid already shows), the cells that
// changed flash once, and while an agent's writes are arriving the
// grid says so. The event carries only the table and the history entry it
// appended; every refetch is the person's own entitled read.
// docs/plans/2026-11-17-team-databases/interface.md → "Live changes"

export type TableLive = {
  /** The agent whose writes are arriving, named from the latest history entry; null otherwise. */
  agentName: string | null
  /** When the last change by someone else was heard, for the grid's flash. */
  heardAt: number | null
  /** Whether the change just heard is the person's own write coming back, which does not flash. */
  isOwn: () => boolean
}

/** A write this tab made answered with this history entry: the person's own change coming back. */
const ownWrite = (client: QueryClient, seq: number): boolean =>
  client.getMutationCache().getAll().some((mutation) => mutation.state.status === 'success'
    && (mutation.state.data as { seq?: unknown } | undefined)?.seq === seq)

export const useTableLiveChanges = (tableId: string): TableLive => {
  const client = useQueryClient()
  const { me, token } = useAuthSession()
  const organizationId = me?.context.organizationId
  const [heard, setHeard] = useState<{ seq: number; at: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const history = useTableHistory(tableId, heard !== null)

  useEffect(() => {
    if (!token || !organizationId) return undefined
    return subscribeAgentActivity(token, {
      scope: { channelIds: [], dashboardIds: [], organizationId },
      onState: () => undefined,
      onMessage: (message) => {
        if (message.type !== 'event' || message.event !== 'table.changed' || message.data.tableId !== tableId) return
        // The person's own write coming back: the grid already shows it, and reads once its writes settle.
        if (ownWrite(client, message.data.seq)) return
        const at = Date.now()
        setNow(at)
        setHeard({ seq: message.data.seq, at })
        // While this tab's writes are still going out, a read now could land before them and undo what the
        // grid shows; the read they make once they have settled brings this change too.
        if (client.isMutating({ mutationKey: tableKeys.write(tableId) }) > 0) return
        void client.invalidateQueries({ queryKey: tableKeys.rows(tableId) })
        void client.invalidateQueries({ queryKey: tableKeys.detail(tableId) })
        void client.invalidateQueries({ queryKey: tableKeys.history(tableId) })
      },
    }).unsubscribe
  }, [client, organizationId, tableId, token])

  // The line goes once the writes have stopped arriving for a while.
  useEffect(() => {
    if (!heard) return undefined
    const timer = window.setTimeout(() => setNow(Date.now()), AGENT_LINE_MS + 50)
    return () => window.clearTimeout(timer)
  }, [heard])

  const latest = history.data?.pages[0]?.entries[0]
  const seq = heard?.seq ?? null
  return {
    agentName: updatingAgent({ latest, heard, now }),
    heardAt: heard?.at ?? null,
    isOwn: () => seq !== null && ownWrite(client, seq),
  }
}

/**
 * The cells to light now: what changed between the rows last drawn and the
 * rows now, when the change is one just heard from someone else. Each lit
 * cell fades after a moment.
 */
export const useCellFlash = (rows: readonly TableRow[], live: TableLive | undefined): ReadonlySet<string> => {
  const previous = useRef(rows)
  const [lit, setLit] = useState<ReadonlySet<string>>(() => new Set())
  const heardAt = live?.heardAt ?? null
  const isOwn = live?.isOwn
  useEffect(() => {
    const before = previous.current
    previous.current = rows
    if (before === rows || !flashes(heardAt, Date.now()) || isOwn?.()) return
    const changed = changedCells(before, rows)
    if (changed.size > 0) setLit(changed)
  }, [heardAt, isOwn, rows])
  useEffect(() => {
    if (lit.size === 0) return undefined
    const timer = window.setTimeout(() => setLit(new Set()), FLASH_MS)
    return () => window.clearTimeout(timer)
  }, [lit])
  return lit
}
