import { useState } from 'react'
import { BookmarkPlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { useCreateSavedReply, useTeamReplySpaces } from '../../../facades/comms-saved-replies/hooks'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'

type SaveAsReplyProps = { teamId: string; body: string; disabled: boolean }

/** Opens a Knowledge draft for human review; never publishes conversation text. */
export const SaveAsReply = ({ teamId, body, disabled }: SaveAsReplyProps) => {
  const { t } = useTranslation('commsSavedReplies')
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [spaceId, setSpaceId] = useState('')
  const [title, setTitle] = useState('')
  const [draftBody, setDraftBody] = useState('')
  const [error, setError] = useState('')
  const spaces = useTeamReplySpaces(teamId, open)
  const writableSpaces = spaces.isSuccess ? spaces.data.filter((space) => space.canWrite) : []
  const selectedSpace = writableSpaces.find((space) => space.id === spaceId) ?? writableSpaces[0]
  const create = useCreateSavedReply()

  const save = async () => {
    if (disabled || !selectedSpace || !title.trim() || !draftBody.trim()) return
    try {
      setError('')
      const page = await create.mutateAsync({ space: selectedSpace, page: {
        title: title.trim(), body: draftBody.trim(),
      } })
      setOpen(false)
      setTitle('')
      setDraftBody('')
      void navigate(`/knowledge-base/spaces/${encodeURIComponent(page.spaceId)}?pageId=${encodeURIComponent(page.id)}`)
    } catch { setError(t('saveFailed')) }
  }

  return <>
    <button aria-label={t('save.open')} className="comms-icon-button" disabled={disabled || !body.trim() || !teamId}
      onClick={() => { setDraftBody(body); setOpen(true) }} title={t('save.open')} type="button">
      <BookmarkPlus aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
    </button>
    <Dialog onClose={() => setOpen(false)} open={open} title={t('save.title')}>
      <div className="grid gap-4">
        <p className="text-sm text-[var(--tx2)]">{t('save.review')}</p>
        <QueryState query={spaces} loadingLabel={t('loading')} errorLabel={t('loadFailed')}>
          {() => writableSpaces.length ? <>
            {writableSpaces.length > 1 ? (
              <FormField label={t('space')} required>
                <select className="admin-input" onChange={(event) => setSpaceId(event.target.value)}
                  value={selectedSpace?.id ?? ''}>
                  {writableSpaces.map((space) => <option key={space.id} value={space.id}>{space.name}</option>)}
                </select>
              </FormField>
            ) : null}
            <FormField label={t('save.name')} required>
              <Input maxLength={240} onChange={(event) => setTitle(event.target.value)} value={title} />
            </FormField>
            <FormField id="saved-reply-body" label={t('save.body')} required>
              <textarea className="admin-input min-h-40 w-full" id="saved-reply-body"
                onChange={(event) => setDraftBody(event.target.value)}
                value={draftBody} />
            </FormField>
            <FormError>{error}</FormError>
            <FormActions>
              <button className="admin-button admin-button-secondary" onClick={() => setOpen(false)}
                type="button">{t('cancel')}</button>
              <button className="admin-button admin-button-primary"
                disabled={!title.trim() || !draftBody.trim() || create.isPending}
                onClick={() => void save()} type="button">{t('save.draft')}</button>
            </FormActions>
          </> : <p className="text-sm text-[var(--tx2)]">
            {t('noWritableSpaces')}{' '}<Link to="/comms/saved-replies">{t('manage')}</Link>
          </p>}
        </QueryState>
      </div>
    </Dialog>
  </>
}
