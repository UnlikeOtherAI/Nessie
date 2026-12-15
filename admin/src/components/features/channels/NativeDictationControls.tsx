import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { localDictationRequest } from '../../../facades/voice/local-dictation'
import { Section } from '../../shared/PageBody'

/** The native window owns history and shortcut editing for every desktop entry point. */
export const NativeDictationControls = () => {
  const { t } = useTranslation('channels')
  const [failed, setFailed] = useState(false)
  const [opening, setOpening] = useState(false)
  const open = async () => {
    setFailed(false); setOpening(true)
    try { await localDictationRequest({ action: 'open' }) }
    catch { setFailed(true) }
    finally { setOpening(false) }
  }
  return <Section title={t('child.voice.local.historyTitle')}>
    <button type="button" className="admin-button admin-button-secondary justify-self-start" disabled={opening}
      onClick={() => void open()}>{t('child.voice.local.openNative')}</button>
    {failed ? <p role="alert">{t('child.voice.local.nativeFailed')}</p> : null}
  </Section>
}
