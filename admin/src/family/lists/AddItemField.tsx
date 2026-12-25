import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { VoiceDictationControl } from '../../components/features/channels/VoiceDictationControl'
import { Icon } from '../../components/primitives/icons'

import type { PhotoState } from './usePhotoToList'

/**
 * The add field at the top of a list. Enter adds and empties it, and focus
 * stays, so several items go in one after another. The microphone is the
 * chat's own dictation and writes what was said into the field. On Shopping a
 * camera button sends a photo to the helper who keeps the lists.
 */
export const AddItemField = ({ onAdd, photo, placeholder }: {
  onAdd: (title: string) => void
  photo?: { onPick: (file: File) => void; ready: boolean; state: PhotoState }
  placeholder: string
}) => {
  const { t } = useTranslation('family-lists')
  const [value, setValue] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const add = () => {
    const title = value.trim()
    if (!title) return
    onAdd(title)
    setValue('')
  }
  return (
    <div className="flist-add">
      <form
        className="flist-add-field"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <Icon className="flist-add-plus" name="plus" />
        <input
          aria-label={t('add.label')}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={500}
          onChange={(event) => setValue(event.target.value)}
          placeholder={placeholder}
          value={value}
        />
        <VoiceDictationControl
          onInsertTranscript={(text) => setValue((current) => [current.trim(), text.trim()].filter(Boolean).join(' '))} />
        {photo ? (
          <>
            <button
              aria-label={t('photo.button')}
              className="flist-add-camera"
              disabled={!photo.ready || photo.state === 'sending'}
              onClick={() => fileInput.current?.click()}
              title={t('photo.button')}
              type="button"
            >
              <Icon name="camera" />
            </button>
            <input
              accept="image/*"
              aria-label={t('photo.button')}
              className="flist-hidden-input"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) photo.onPick(file)
              }}
              ref={fileInput}
              tabIndex={-1}
              type="file"
            />
          </>
        ) : null}
      </form>
      {photo?.state === 'sending' ? <p className="flist-line" role="status">{t('photo.sending')}</p> : null}
      {photo?.state === 'failed' ? <p className="flist-line" data-tone="refused" role="alert">{t('photo.failed')}</p> : null}
    </div>
  )
}
