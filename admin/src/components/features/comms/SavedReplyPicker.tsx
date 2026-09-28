import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { QueryState } from '../../shared/QueryState'
import {
  SAVED_REPLY_LABEL, useSavedReplies, useTeamReplySpaces,
} from '../../../facades/comms-saved-replies/hooks'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useApiClient } from '../../../providers/ApiClientProvider'

type SavedReplyPickerProps = {
  teamId: string
  disabled: boolean
  onSelect: (body: string) => void
}

/** Inserts only the published version; a visible writer draft is never reply text. */
export const SavedReplyPicker = ({ teamId, disabled, onSelect }: SavedReplyPickerProps) => {
  const { t } = useTranslation('commsSavedReplies')
  const api = useApiClient()
  const [open, setOpen] = useState(false)
  const [spaceId, setSpaceId] = useState('')
  const [query, setQuery] = useState('')
  const [selecting, setSelecting] = useState(false)
  const [selectionError, setSelectionError] = useState(false)
  const spaces = useTeamReplySpaces(teamId, open)
  const teamSpaces = spaces.isSuccess ? spaces.data : []
  const selectedSpaceId = teamSpaces.some((space) => space.id === spaceId)
    ? spaceId : teamSpaces[0]?.id ?? ''
  const replies = useSavedReplies(open ? selectedSpaceId : '', query)
  const hits = replies.data?.pages.flatMap((page) => page.hits)
    .filter(({ page }) => page.status === 'published' && Boolean(page.publishedVersion?.body)) ?? []

  const select = async (pageId: string) => {
    setSelecting(true)
    setSelectionError(false)
    try {
      // Re-read through Knowledge's live page access before copying any body.
      const page = await api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${pageId}`)
      if (page.spaceId !== selectedSpaceId || !page.labels.includes(SAVED_REPLY_LABEL)
        || page.status !== 'published' || !page.publishedVersion?.body) throw new Error('Reply unavailable')
      onSelect(page.publishedVersion.body)
      setOpen(false)
    } catch { setSelectionError(true) }
    finally { setSelecting(false) }
  }

  return <div className="grid gap-2">
    <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled || !teamId}
      onClick={() => setOpen((value) => !value)} type="button">
      {t('picker.open')}
    </button>
    {open ? <div className="grid gap-3 rounded-lg border border-[var(--line)] p-3">
      <QueryState query={spaces} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
        {() => teamSpaces.length ? <>
          <label className="grid gap-1 text-sm">
            <span>{t('space')}</span>
            <select className="admin-input" onChange={(event) => setSpaceId(event.target.value)}
              value={selectedSpaceId}>
              {teamSpaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span>{t('search')}</span>
            <input className="admin-input" onChange={(event) => setQuery(event.target.value)} value={query} />
          </label>
          <QueryState query={replies} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
            {() => <div className="grid gap-2">
              {hits.length ? hits.map(({ page }) => <button
                className="rounded-md border border-[var(--line)] p-2 text-left hover:bg-[var(--surface-hover)]"
                disabled={disabled || selecting} key={page.id}
                onClick={() => void select(page.id)} type="button">
                <span className="block font-medium">{page.title}</span>
                {page.summary ? <span className="block text-sm text-[var(--tx2)]">{page.summary}</span> : null}
              </button>) : <p className="text-sm text-[var(--tx2)]">{t('picker.empty')}</p>}
              {selectionError ? <p role="alert" className="text-sm text-[var(--danger-text)]">
                {t('picker.unavailable')}
              </p> : null}
              {replies.hasNextPage ? <button className="admin-button admin-button-secondary"
                disabled={replies.isFetchingNextPage} onClick={() => void replies.fetchNextPage()} type="button">
                {t('more')}
              </button> : null}
            </div>}
          </QueryState>
        </> : <p className="text-sm text-[var(--tx2)]">
          {t('noSpaces')}{' '}<Link to="/comms/saved-replies">{t('manage')}</Link>
        </p>}
      </QueryState>
    </div> : null}
  </div>
}
