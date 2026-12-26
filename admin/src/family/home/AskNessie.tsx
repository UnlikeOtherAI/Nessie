import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FamField, FamLink, FamRoundButton } from '@nessie/family-ui'

import { VoiceDictationControl } from '../../components/features/channels/VoiceDictationControl'
import { Icon } from '../../components/primitives/icons'
import { useUploadAttachment } from '../../facades/messages/hooks'
import { claimError } from '../../lib/claimed-errors'
import { useAssistantChat } from '../chat/useAssistantChat'

/**
 * Ask Nessie: type it, say it, or add a photo, then Ask. Ask opens the
 * person's own conversation with their assistant and sends what they wrote as
 * their own message, through the Chat section's one way of doing it
 * (`useAssistantChat`); with nothing typed it only opens the conversation. The
 * microphone is the chat's own dictation and writes into the field. A photo
 * (a school letter, the fridge) goes as an ordinary attachment of that message.
 */
export const AskNessie = () => {
  const { t } = useTranslation('family-home')
  const assistant = useAssistantChat()
  const upload = useUploadAttachment()
  const fileInput = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [failed, setFailed] = useState(false)
  const busy = assistant.pending || upload.isPending
  const ask = async () => {
    const content = value.trim()
    setFailed(false)
    try {
      const attachment = photo ? await upload.mutateAsync(photo) : null
      await assistant.open(content || attachment ? {
        content: content || t('ask.photoLine'),
        ...(attachment ? { attachmentIds: [attachment.id] } : {}),
      } : undefined)
      setValue('')
      setPhoto(null)
    } catch (failure) {
      claimError(failure)
      setFailed(true)
    }
  }
  return (
    <div className="fhome-ask-slot" data-testid="fhome-ask">
      <FamField icon={<Icon name="sparkles" />} onSubmit={(event) => { event.preventDefault(); void ask() }}>
        <input
          aria-label={t('ask.label')}
          autoComplete="off"
          enterKeyHint="send"
          maxLength={4000}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t('ask.placeholder')}
          type="text"
          value={value}
        />
        <VoiceDictationControl disabled={busy}
          onInsertTranscript={(text) => setValue((current) => [current.trim(), text.trim()].filter(Boolean).join(' '))} />
        <FamRoundButton aria-label={t('ask.photo')} data-testid="fhome-ask-photo" disabled={busy}
          onClick={() => fileInput.current?.click()}>
          <Icon name="camera" />
        </FamRoundButton>
        <input accept="image/*" aria-label={t('ask.photo')} className="fhome-hidden-input"
          onChange={(event) => { setPhoto(event.target.files?.[0] ?? null); event.target.value = '' }}
          ref={fileInput} tabIndex={-1} type="file" />
        <FamRoundButton aria-label={t('ask.button')} data-filled={value.trim() || photo ? '' : undefined}
          data-testid="fhome-ask-button" disabled={!assistant.ready || busy} tone="action" type="submit">
          <Icon name="arrowUp" />
        </FamRoundButton>
      </FamField>
      {photo ? (
        <p className="fhome-ask-photo" data-testid="fhome-ask-photo-name">
          <span>{t('ask.photoAdded', { name: photo.name })}</span>
          <FamLink onClick={() => setPhoto(null)}>{t('ask.photoRemove')}</FamLink>
        </p>
      ) : null}
      {failed ? <p className="fhome-error" role="alert">{t('ask.failed')}</p> : null}
    </div>
  )
}
