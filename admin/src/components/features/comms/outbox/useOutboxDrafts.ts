import { useEffect, useMemo, useSyncExternalStore } from 'react'

import { useUpdateOutboxItem } from '../../../../facades/comms/outbox'
import { useTeamContentContext } from '../../../../providers/useTeamContentContext'
import { OutboxDraftSession } from './outbox-draft-session'
import type { OutboxItem, OutboxMessage } from '../../../../facades/comms/outbox-model'

// A failed save survives closing the reader. Scope the in-memory copy to this authenticated client and team.
const sessions = new WeakMap<object, OutboxDraftSession>()

export const useOutboxDrafts = (id: string | undefined) => {
  const context = useTeamContentContext()
  const session = useMemo(() => {
    const current = sessions.get(context) ?? new OutboxDraftSession()
    sessions.set(context, current)
    return current
  }, [context])
  useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
  const unsaved = session.hasUnsaved()
  useEffect(() => {
    if (!unsaved) return
    const confirmLeave = (event: BeforeUnloadEvent) => {
      if (session.hasUnsaved()) event.preventDefault()
    }
    window.addEventListener('beforeunload', confirmLeave)
    return () => window.removeEventListener('beforeunload', confirmLeave)
  }, [session, unsaved])
  const { mutateAsync: save } = useUpdateOutboxItem()
  useEffect(() => () => {
    if (id) void session.close(id, save).catch(() => undefined)
  }, [id, save, session])

  const change = (item: OutboxItem, message: OutboxMessage) => session.change(item, message, save)
  return {
    change,
    saveProblem: (itemId: string) => session.saveProblem(itemId),
    conflict: (item: OutboxItem) => session.conflict(item),
    canReapply: (item: OutboxItem) => session.canReapply(item),
    flush: (item: OutboxItem) => session.flush(item, save), forget: (itemId: string) => session.forget(itemId),
    withDraft: session.withDraft,
    forQueue: session.forQueue,
    reapply: (item: OutboxItem) => {
      const local = session.conflict(item)
      if (!local || !session.canReapply(item)) return
      session.forget(item.id)
      change(item, local)
    },
  }
}
