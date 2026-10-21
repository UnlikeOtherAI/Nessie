import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useCreateSavedReply, useTeamReplySpaces } from '../../../facades/comms-saved-replies/hooks'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'

type SaveAsReplyProps = { teamId: string; body: string; open: boolean; onClose: () => void }

/**
 * Saves what a person wrote as a reply the team can reuse, reached from the
 * saved-replies picker. It opens a Knowledge draft for human review and never
 * publishes conversation text.
 */
export const SaveAsReply = ({ teamId, body, open, onClose }: SaveAsReplyProps) => {
  const { t } = useTranslation('commsSavedReplies')
  const navigate = useOpenRoute()
  const [spaceId, setSpaceId] = useState('')
  const [title, setTitle] = useState('')
  const [draftBody, setDraftBody] = useState('')
  const [error, setError] = useState('')
  const spaces = useTeamReplySpaces(teamId, open)
  const writableSpaces = spaces.isSuccess ? spaces.data.filter((space) => space.canWrite) : []
  const selectedSpace = writableSpaces.find((space) => space.id === spaceId) ?? writableSpaces[0]
  const create = useCreateSavedReply()
  // The dialog starts from what is in the editor the moment it opens.
  useEffect(() => {
    if (open) {
      setDraftBody(body)
      setError('')
    }
  }, [body, open])

  const save = async () => {
    if (!selectedSpace || !title.trim() || !draftBody.trim()) return
    try {
      setError('')
      const page = await create.mutateAsync({ space: selectedSpace, page: {
        title: title.trim(), body: draftBody.trim(),
      } })
      onClose()
      setTitle('')
      setDraftBody('')
      void navigate(`/knowledge-base/spaces/${encodeURIComponent(page.spaceId)}?pageId=${encodeURIComponent(page.id)}`)
    } catch { setError(t('saveFailed')) }
  }

  return (
    <Dialog onClose={onClose} open={open} title={t('save.title')}>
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
              <button className="admin-button admin-button-secondary" onClick={onClose}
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
  )
}
