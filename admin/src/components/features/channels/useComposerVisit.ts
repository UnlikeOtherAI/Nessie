import { useLayoutEffect, useMemo, useRef } from 'react'
import { readStored, removeStored, writeStored } from '../../../lib/draft-storage'
import { isCurrentTeamContent } from '../../../lib/team-content-context'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { reviveComposerDraft, type ComposerDraft } from './composer-draft'

/** A file sent from a separate paste leaves the original words and tags in the editor. */
export const afterComposerSend = (draft: ComposerDraft): ComposerDraft | null =>
  draft.sendAttempt?.preserveDraftText && draft.text.trim()
    ? { attachments: [], text: draft.text, mentionRanges: draft.mentionRanges }
    : null

/**
 * Replies share a draft between Inbox and the channel. A request can outlive
 * the editor that started it. Once that visit ends, only settle the matching
 * stored attempt. Its original in-memory draft no longer owns the storage key.
 */
export const useComposerVisit = (key: string | null) => {
  const team = useTeamContentContext()
  const active = useRef<symbol | null>(null)
  const visit = useMemo(() => {
    const id = Symbol()
    return {
      id,
      isOpen: () => active.current === id && isCurrentTeamContent(team),
      settleClosed: (clientMessageId: string, outcome: 'sent' | 'refused') => {
        if (!key || active.current === id || !isCurrentTeamContent(team)) return
        const stored = reviveComposerDraft(readStored(key))
        if (stored?.sendAttempt?.clientMessageId !== clientMessageId) return
        if (outcome === 'refused') {
          delete stored.sendAttempt
          writeStored(key, stored)
          return
        }
        if (stored.sendAttempt.directCopies?.length) {
          stored.sendAttempt.sourcePosted = true
          writeStored(key, stored)
          return
        }
        const remaining = afterComposerSend(stored)
        if (remaining) writeStored(key, remaining)
        else removeStored(key)
      },
    }
  }, [key, team])
  useLayoutEffect(() => {
    active.current = visit.id
    return () => { active.current = null }
  }, [visit])
  return visit
}
