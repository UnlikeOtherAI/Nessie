import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../components/shared/Dialog'
import { claimError } from '../../lib/claimed-errors'
import { FamilyButton } from '../shell'
import type { NoteShelf } from './note-model'

/**
 * New note asks one thing: which shelf it goes on. Choosing one makes the note
 * there, named "New note" until its title is typed, and opens it.
 */
export const NewNoteDialog = ({ onClose, onCreate }: {
  onClose: () => void
  onCreate: (shelf: NoteShelf) => Promise<unknown>
}) => {
  const { t } = useTranslation('family-notes')
  const [creating, setCreating] = useState<NoteShelf | null>(null)
  const [error, setError] = useState<string | null>(null)

  const create = async (shelf: NoteShelf) => {
    setCreating(shelf)
    setError(null)
    try {
      await onCreate(shelf)
    } catch (failure) {
      claimError(failure)
      setError(t('new.failed'))
      setCreating(null)
    }
  }

  return (
    <Dialog
      dismissDisabled={creating !== null}
      footer={<FamilyButton disabled={creating !== null} onClick={onClose} tone="quiet">{t('new.cancel')}</FamilyButton>}
      onClose={onClose}
      open
      title={t('new.title')}
    >
      <div className="fnote-new">
        {(['family', 'mine'] as const).map((shelf) => (
          <button
            className="fnote-new-choice"
            disabled={creating !== null}
            key={shelf}
            onClick={() => void create(shelf)}
            type="button"
          >
            <span className="fnote-new-choice-title">{t(`shelf.${shelf}.title`)}</span>
            <span className="fnote-new-choice-who">{t(`shelf.${shelf}.who`)}</span>
          </button>
        ))}
        {error ? <p className="fnote-error" role="alert">{error}</p> : null}
      </div>
    </Dialog>
  )
}
