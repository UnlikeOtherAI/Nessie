import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { localDictationRequest } from '../../../facades/voice/local-dictation'
import { isDesktopApp } from '../../../lib/desktop'
import { Section } from '../../shared/PageBody'

/** Device controls live only in Voice and audio; native app owns registration. */
export const NativeDictationControls = () => {
  const { t } = useTranslation('channels')
  const [shortcut, setShortcut] = useState('')
  const [failed, setFailed] = useState<'native' | 'shortcut' | null>(null)
  useEffect(() => {
    let mounted = true
    void localDictationRequest({ action: 'settings' }).then((value) => {
      if (mounted && value && typeof value === 'object' && 'shortcut' in value && typeof value.shortcut === 'string') {
        setShortcut(value.shortcut)
      }
    }).catch(() => { if (mounted) setFailed('native') })
    return () => { mounted = false }
  }, [])
  const act = async (action: 'open' | 'shortcut') => {
    setFailed(null)
    try { await localDictationRequest({ action, shortcut }) }
    catch { setFailed(action === 'shortcut' ? 'shortcut' : 'native') }
  }
  return <>
    {isDesktopApp() ? <Section title={t('child.voice.local.shortcutTitle')}>
      <label htmlFor="dictation-shortcut">{t('child.voice.local.shortcut')}</label>
      <input id="dictation-shortcut" className="admin-input" value={shortcut}
        aria-describedby="dictation-shortcut-help" onChange={(event) => setShortcut(event.target.value)} maxLength={100} />
      <p id="dictation-shortcut-help">{t('child.voice.local.shortcutHelp')}</p>
      <button type="button" className="admin-button admin-button-secondary justify-self-start" onClick={() => void act('shortcut')}>
        {t('child.voice.local.saveShortcut')}</button>
    </Section> : null}
    <Section title={t('child.voice.local.historyTitle')}>
      <button type="button" className="admin-button admin-button-secondary justify-self-start" onClick={() => void act('open')}>
        {t('child.voice.local.openNative')}</button>
    </Section>
    {failed ? <p role="alert">{t(failed === 'shortcut' ? 'child.voice.local.shortcutFailed' : 'child.voice.local.nativeFailed')}</p> : null}
  </>
}
