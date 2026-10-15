import { useEffect, useImperativeHandle, useState, type Ref, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Popover } from '../../overlays/Popover'
import type { PopoverAnchorRect } from '../../overlays/placePopover'
import { QueryState } from '../../shared/QueryState'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import {
  SAVED_REPLY_LABEL, useSavedReplies, useTeamReplySpaces,
} from '../../../facades/comms-saved-replies/hooks'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useApiClient } from '../../../providers/ApiClientProvider'

/** The keys a composer hands the picker while the caret stays in the text. */
export type SavedReplyKeyboard = {
  /** True when the picker used the key, so the textarea must not. */
  handleKey: (key: string) => boolean
}

type SavedReplyPickerProps = {
  teamId: string
  open: boolean
  onClose: () => void
  onSelect: (body: string) => void
  /** What the popover hangs off: the textarea for `/`, the toolbar button otherwise. */
  anchorRef: RefObject<HTMLElement | null>
  /** The caret line a `/` was typed on. */
  anchorRect?: PopoverAnchorRect | null
  /**
   * The text typed after `/`. Absent, the picker was opened from its button
   * and carries a search field of its own.
   */
  query?: string
  keyboardRef?: Ref<SavedReplyKeyboard>
  /**
   * Saves what is in the editor as a reply of its own; absent while there is
   * nothing written. Offered from the toolbar button, never over a `/`.
   */
  onSaveDraft?: () => void
}

const SEARCH_DEBOUNCE_MS = 200

/**
 * The composer's one saved-reply picker (docs/plans/2026-09-28-comms/inbox.md §5),
 * opened by `/` in the text or by the toolbar button. It inserts only the
 * published version; a visible writer draft is never reply text.
 */
export const SavedReplyPicker = ({
  anchorRect = null, anchorRef, keyboardRef, onClose, onSaveDraft, onSelect, open, query, teamId,
}: SavedReplyPickerProps) => {
  const { t } = useTranslation('commsSavedReplies')
  const api = useApiClient()
  const [spaceId, setSpaceId] = useState('')
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)
  const [selecting, setSelecting] = useState(false)
  const [selectionError, setSelectionError] = useState(false)
  const typed = useDebouncedValue(query ?? search, SEARCH_DEBOUNCE_MS)
  const spaces = useTeamReplySpaces(teamId, open)
  const teamSpaces = spaces.isSuccess ? spaces.data : []
  const selectedSpaceId = teamSpaces.some((space) => space.id === spaceId)
    ? spaceId : teamSpaces[0]?.id ?? ''
  const replies = useSavedReplies(open ? selectedSpaceId : '', typed)
  const hits = replies.data?.pages.flatMap((page) => page.hits)
    .filter(({ page }) => page.status === 'published' && Boolean(page.publishedVersion?.body)) ?? []

  useEffect(() => { setActive(0) }, [typed, selectedSpaceId, open])
  useEffect(() => {
    if (!open) {
      setSearch('')
      setSelectionError(false)
    }
  }, [open])

  const select = async (pageId: string) => {
    setSelecting(true)
    setSelectionError(false)
    try {
      // Re-read through Knowledge's live page access before copying any body.
      const page = await api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${pageId}`)
      if (page.spaceId !== selectedSpaceId || !page.labels.includes(SAVED_REPLY_LABEL)
        || page.status !== 'published' || !page.publishedVersion?.body) throw new Error('Reply unavailable')
      onSelect(page.publishedVersion.body)
    } catch { setSelectionError(true) }
    finally { setSelecting(false) }
  }

  useImperativeHandle(keyboardRef, () => ({
    handleKey: (key: string) => {
      if (!open) return false
      if (key === 'Escape') { onClose(); return true }
      if (hits.length === 0) return false
      if (key === 'ArrowDown') { setActive((index) => Math.min(index + 1, hits.length - 1)); return true }
      if (key === 'ArrowUp') { setActive((index) => Math.max(index - 1, 0)); return true }
      if (key === 'Enter') {
        const hit = hits[Math.min(active, hits.length - 1)]
        if (hit && !selecting) void select(hit.page.id)
        return true
      }
      return false
    },
  }))

  return (
    <Popover
      anchorRect={anchorRect}
      anchorRef={anchorRef}
      className="comms-reply-picker"
      label={t('picker.open')}
      onClose={onClose}
      open={open}
      placement="top-start"
    >
      <QueryState query={spaces} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
        {() => teamSpaces.length ? <>
          {teamSpaces.length > 1 || query === undefined ? (
            <div className="grid gap-2 border-b border-[color:var(--sep)] p-2">
              {teamSpaces.length > 1 ? (
                <select aria-label={t('space')} className="admin-input admin-input-compact w-full"
                  onChange={(event) => setSpaceId(event.target.value)} value={selectedSpaceId}>
                  {teamSpaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
                </select>
              ) : null}
              {query === undefined ? (
                <input
                  aria-label={t('search')}
                  autoFocus
                  className="admin-input admin-input-compact w-full"
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (hits.length === 0) return
                    if (event.key === 'ArrowDown') {
                      event.preventDefault()
                      setActive((index) => Math.min(index + 1, hits.length - 1))
                    } else if (event.key === 'ArrowUp') {
                      event.preventDefault()
                      setActive((index) => Math.max(index - 1, 0))
                    } else if (event.key === 'Enter') {
                      event.preventDefault()
                      const hit = hits[Math.min(active, hits.length - 1)]
                      if (hit && !selecting) void select(hit.page.id)
                    }
                  }}
                  placeholder={t('search')}
                  value={search}
                />
              ) : null}
            </div>
          ) : null}
          <QueryState query={replies} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
            {() => <div className="grid py-1">
              {hits.length ? hits.map(({ page }, index) => <button
                aria-current={index === active ? 'true' : undefined}
                className="comms-reply-option"
                disabled={selecting} key={page.id}
                onClick={() => void select(page.id)}
                // Keep the caret in the text while a reply is picked with the pointer.
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                type="button">
                <span className="block truncate font-medium">{page.title}</span>
                {page.summary ? <span className="comms-reply-summary block truncate">{page.summary}</span> : null}
              </button>) : <p className="px-3 py-2 text-sm text-[color:var(--tx2)]">{t('picker.empty')}</p>}
              {selectionError ? <p role="alert" className="px-3 py-2 text-sm text-[color:var(--danger-text)]">
                {t('picker.unavailable')}
              </p> : null}
              {replies.hasNextPage ? <button className="admin-button admin-button-secondary admin-button-compact mx-2 my-1"
                disabled={replies.isFetchingNextPage} onClick={() => void replies.fetchNextPage()} type="button">
                {t('more')}
              </button> : null}
            </div>}
          </QueryState>
          {query === undefined ? (
            <div className="comms-reply-picker-foot">
              <span className="comms-reply-tip">{t('picker.slashTip')}</span>
              {onSaveDraft ? (
                <button className="comms-text-button shrink-0" onClick={onSaveDraft} type="button">
                  {t('picker.saveDraft')}
                </button>
              ) : null}
            </div>
          ) : null}
        </> : <p className="p-3 text-sm text-[color:var(--tx2)]">
          {t('noSpaces')}{' '}<Link to="/comms/saved-replies">{t('manage')}</Link>
        </p>}
      </QueryState>
    </Popover>
  )
}
