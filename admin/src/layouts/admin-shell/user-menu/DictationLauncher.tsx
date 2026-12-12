import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import dictationIcon from '../../../components/primitives/assets/nessie-dictation.svg'
import { hasNativeDictationControls, localDictationRequest } from '../../../facades/voice/local-dictation'
import { isDesktopApp } from '../../../lib/desktop'

/** A doorway to the same local window as Voice and audio and the Mac app menu. */
export const DictationLauncher = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('channels')
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!isDesktopApp() || !hasNativeDictationControls()) return null
  const open = async () => {
    setOpening(true)
    setFailed(false)
    try {
      await localDictationRequest({ action: 'open' })
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setOpening(false)
    }
  }
  return <>
    <button className="admin-account-menu-row" type="button" disabled={opening} onClick={() => void open()}>
      <img alt="" aria-hidden="true" className="size-5 shrink-0" src={dictationIcon} />
      <span>{t('child.voice.local.appName')}</span>
    </button>
    {failed ? <p className="px-2.5 py-2 text-sm text-[color:var(--danger)]" role="alert">
      {t('child.voice.local.nativeFailed')}
    </p> : null}
  </>
}
