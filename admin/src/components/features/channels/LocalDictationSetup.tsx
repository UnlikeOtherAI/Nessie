import { NativeDictationControls } from './NativeDictationControls'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hasLocalDictation, hasNativeDictationControls, localDictationRequest, useLocalDictation } from '../../../facades/voice/local-dictation'
import { isDesktopApp } from '../../../lib/desktop'
import { Dialog } from '../../shared/Dialog'
import { Section } from '../../shared/PageBody'
import { Switch } from '../../primitives/Switch'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

/** Shared by the first microphone tap and AI Models; all state comes from
 * this native installation, never the selected team's server configuration. */
export const LocalDictationSettings = ({ service = false, onClose }: { service?: boolean; onClose?: () => void }) => {
  const { t } = useTranslation('channels')
  const { status, error } = useLocalDictation(true)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [renewed, setRenewed] = useState(false)
  const act = async (action: 'download' | 'enable' | 'service' | 'serviceKey', enabled?: boolean) => {
    setPending(true); setFailed(false); setToken(null); setRenewed(false)
    try { await localDictationRequest({ action, enabled }); setRenewed(action === 'serviceKey') }
    catch { setFailed(true) }
    finally { setPending(false) }
  }
  const reveal = async () => {
    try {
      const value = await localDictationRequest({ action: 'token' })
      if (value && typeof value === 'object' && 'token' in value && typeof value.token === 'string') setToken(value.token)
    } catch { setFailed(true) }
  }
  if (!hasLocalDictation()) return <p>{t('child.voice.local.nativeOnly')}</p>
  const busy = status?.phase === 'downloading' || status?.phase === 'checking'
  const buttonClass = `admin-button admin-button-secondary${service ? ' justify-self-start' : ''}`
  return (
    <div className="grid gap-3">
      {!service && status?.phase === 'unsupported'
        ? <p>{t('child.voice.local.settingsIntro')}</p> : null}
      {status && ['missing', 'error'].includes(status.phase) ? <p>{t('child.voice.local.description')}</p> : null}
      {error || failed ? <p role="alert">{t('child.voice.local.failed')}</p> : null}
      {status?.phase === 'error' ? <p role="alert">{t('child.voice.local.setupFailed')}</p> : null}
      {!status ? <p role="status">{t('child.voice.local.checking')}</p> : null}
      {status?.phase === 'unsupported' ? <p>{t('child.voice.local.unsupported')}</p> : null}
      {status && busy ? <div role="status" className="grid gap-2">
        <label htmlFor="local-dictation-progress">{t(status.phase === 'checking'
          ? 'child.voice.local.checking' : 'child.voice.local.progress', {
          percent: Math.floor(status.downloadedBytes / status.totalBytes * 100),
        })}</label>
        <progress id="local-dictation-progress" className="h-2 w-full accent-[var(--accent)]"
          max={status.totalBytes} value={status.downloadedBytes} />
        <p className="text-sm text-[color:var(--tx2)]">{t('child.voice.local.keepDownloading')}</p>
      </div> : null}
      {status && ['missing', 'error'].includes(status.phase) ? <button className="admin-button admin-button-primary" disabled={pending}
        onClick={() => void act('download')} type="button">
        {t(status.phase === 'error' ? 'child.voice.local.retry' : 'child.voice.local.download')}</button> : null}
      {status?.phase === 'ready' ? <>
        <p role="status">{t(status.enabled ? 'child.voice.local.ready' : 'child.voice.local.disabled')}</p>
        {service || !status.enabled ? <button className={buttonClass} disabled={pending}
          onClick={() => void act('enable', !status.enabled)} type="button">
          {t(status.enabled ? 'child.voice.local.disable' : 'child.voice.local.enable')}</button> : null}
        {onClose && status.enabled ? <button className="admin-button admin-button-primary" type="button"
          onClick={onClose}>{t('child.voice.local.done')}</button> : null}
        {service && isDesktopApp() ? <Section title={t('child.voice.local.otherApps')} className="mt-4">
          <div className="flex items-start justify-between gap-4">
            <p id="local-dictation-service-description">{t('child.voice.local.serviceDescription')}</p>
            <Switch checked={!!status.serviceUrl} describedBy="local-dictation-service-description" disabled={pending}
              label={t('child.voice.local.startService')} onChange={on => void act('service', on)} />
          </div>
          {status.serviceUrl ? <>
            <p role="status">{t('child.voice.local.serviceReady')}</p>
            <p>{t('child.voice.local.endpointLabel')}</p>
            <code className="break-all text-sm">{status.serviceUrl}</code>
            <button className={buttonClass} onClick={() => void reveal()} type="button">{t('child.voice.local.showToken')}</button>
            {token ? <code className="break-all text-sm" data-private="true" data-sentry-mask>{token}</code> : null}
            <p>{t('child.voice.local.newKeyDescription')}</p>
            <button className={buttonClass} disabled={pending} onClick={() => void act('serviceKey')} type="button">
              {t('child.voice.local.newKey')}</button>
            {renewed ? <p role="status">{t('child.voice.local.newKeyDone')}</p> : null}
          </> : null}
        </Section> : null}
      </> : null}
    </div>
  )
}
export const LocalDictationSection = () => {
  const { t } = useTranslation('channels')
  return <>
    <Section title={t('child.voice.local.title')} description={t('child.voice.local.thisDevice')}>
      <LocalDictationSettings service />
    </Section>
    {hasNativeDictationControls() ? <NativeDictationControls /> : null}
  </>
}
export const LocalDictationSetup = ({ open, onClose, onUseConfigured }: {
  open: boolean; onClose: () => void; onUseConfigured?: () => void
}) => {
  const { t } = useTranslation('channels')
  const openRoute = useOpenRoute()
  return <Dialog open={open} onClose={onClose} title={t('child.voice.local.title')}>
    <div className="grid gap-4">
      <LocalDictationSettings onClose={onClose} />
      {onUseConfigured ? <button className="admin-button admin-button-secondary" type="button" onClick={onUseConfigured}>
        {t('child.voice.local.useConfigured')}
      </button> : null}
      <button className="admin-button admin-button-secondary" type="button" onClick={() => { onClose(); openRoute('/admin/models?tab=audio') }}>
        {t('child.voice.local.openSettings')}
      </button>
    </div>
  </Dialog>
}
