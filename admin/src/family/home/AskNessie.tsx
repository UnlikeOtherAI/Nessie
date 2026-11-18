import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAssistantChat } from '../chat/useAssistantChat'
import { FamilyButton } from '../shell'

/**
 * Ask Nessie: one field and Ask. Ask opens the person's own conversation with
 * their assistant and sends what they typed as their own message, through the
 * Chat section's one way of doing it (`useAssistantChat`); with nothing typed
 * it only opens the conversation.
 */
export const AskNessie = () => {
  const { t } = useTranslation('family-home')
  const assistant = useAssistantChat()
  const [value, setValue] = useState('')
  const [failed, setFailed] = useState(false)
  const ask = () => {
    const content = value.trim()
    setFailed(false)
    assistant.open(content ? { content } : undefined)
      .then(() => setValue(''))
      .catch(() => setFailed(true))
  }
  return (
    <div className="fhome-ask-slot" data-testid="fhome-ask">
      <form className="fhome-ask" onSubmit={(event) => { event.preventDefault(); ask() }}>
        <input
          aria-label={t('ask.label')}
          autoComplete="off"
          enterKeyHint="send"
          maxLength={4000}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t('ask.placeholder')}
          value={value}
        />
        <FamilyButton data-testid="fhome-ask-button" disabled={!assistant.ready || assistant.pending} type="submit">
          {t('ask.button')}
        </FamilyButton>
      </form>
      {failed ? <p className="fhome-error" role="alert">{t('ask.failed')}</p> : null}
    </div>
  )
}
