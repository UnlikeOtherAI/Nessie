import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useBoardTasks } from '../../facades/boards/hooks'
import { claimError } from '../../lib/claimed-errors'
import { useArchiveDoneTasks, useCreateTask, useMoveTask } from '../../facades/tasks/hooks'
import {
  listColumns, serverItems, settlePending, splitItems, withoutPending, withPending,
  type FamilyList, type ListItem, type PendingTicks,
} from './list-model'

/** What the last refused change was, for the one plain line under the add field. */
export type ListRefusal = { kind: 'tick' | 'untick' | 'add'; title: string }

/**
 * One list's items through the board's own read (`useBoardTasks`) and the
 * ticket writers the work board uses: Add is `useCreateTask` onto this board,
 * a tick is `useMoveTask` into the board's done column and an untick back to
 * its first column. A tap shows at once; a refusal puts it back and says so.
 * Clear ticked is `useArchiveDoneTasks` for this board, sent once every tap
 * still on its way has landed, so it clears what the person sees.
 */
export const useListItems = (projectId: string | undefined, list: FamilyList) => {
  const { board } = list
  const read = useBoardTasks(projectId, board.id)
  const move = useMoveTask()
  const create = useCreateTask()
  const archive = useArchiveDoneTasks()
  const moving = useRef(new Set<Promise<unknown>>())
  const [clearing, setClearing] = useState(false)
  const [pending, setPending] = useState<PendingTicks>(() => new Map())
  const [refusal, setRefusal] = useState<ListRefusal | null>(null)
  const columns = useMemo(() => listColumns(board), [board])
  const items = useMemo(() => serverItems(read.data?.tasks ?? [], board), [board, read.data])

  // A tap the server now agrees with stops being drawn over it, so a later
  // change by somebody else shows as theirs.
  useEffect(() => setPending((current) => settlePending(current, items)), [items])

  const split = useMemo(() => splitItems(items, pending), [items, pending])

  const toggle = useCallback((item: ListItem) => {
    if (!columns) return
    const next = item.state === 'open' ? 'ticked' : 'open'
    setRefusal(null)
    setPending((current) => withPending(current, item.task.id, next))
    // `mutateAsync`, not `mutate`'s callbacks: those fire for the latest call
    // only, and two quick taps on two items must each be able to come back.
    const landed = move.mutateAsync({ id: item.task.id, columnId: next === 'ticked' ? columns.ticked.id : columns.open.id })
      .catch((error: unknown) => {
        // The list says it in its own line, so the app-wide toast stays quiet.
        claimError(error)
        setPending((current) => withoutPending(current, item.task.id, next))
        setRefusal({ kind: next === 'ticked' ? 'tick' : 'untick', title: item.task.title ?? '' })
      })
      .finally(() => moving.current.delete(landed))
    moving.current.add(landed)
  }, [columns, move])

  const clearTicked = useCallback(async () => {
    if (!projectId) return
    setClearing(true)
    try {
      await Promise.all(moving.current)
      await archive.mutateAsync({ projectId, boardId: board.id, olderThanDays: null })
    } catch (error) {
      claimError(error)
      throw error
    } finally {
      setClearing(false)
    }
  }, [archive, board.id, projectId])

  const add = useCallback((title: string) => {
    if (!projectId) return
    setRefusal(null)
    void create.mutateAsync({ title, projectId, boardId: board.id })
      .catch((error: unknown) => {
        claimError(error)
        setRefusal({ kind: 'add', title })
      })
  }, [board.id, create, projectId])

  return {
    add,
    adding: create.isPending,
    canTick: columns !== null,
    clearing,
    clearTicked,
    isError: read.isError,
    isPending: read.isPending,
    open: split.open,
    refetch: read.refetch,
    refusal,
    ticked: split.ticked,
    toggle,
  }
}
