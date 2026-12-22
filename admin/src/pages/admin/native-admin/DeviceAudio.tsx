import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  hasLocalDictation, hasNativeDictationControls, localDictationRequest, useLocalDictation,
} from '../../../facades/voice/local-dictation'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { AdminContent } from './AdminContent'

export function DeviceAudio({ publish, title, tabs }: AdminPublisher & { title: string; tabs: AdminItem }) {
  const { t } = useTranslation('channels')
  const { status, error } = useLocalDictation(true)
  const [failed, fail] = useState<'open' | 'setup'>()
  const [pending, wait] = useState(false)
  const act = async (action: 'download' | 'enable' | 'open') => {
    wait(true)
    fail(undefined)
    try {
      await localDictationRequest(action === 'enable' ? { action, enabled: !status?.enabled } : { action })
    } catch { fail(action === 'open' ? 'open' : 'setup') }
    finally { wait(false) }
  }
  const items: AdminItem[] = [tabs, { id: 'dictation', kind: 'row', label: t('child.voice.local.title'),
    detail: t('child.voice.local.thisDevice') }]
  if (!hasLocalDictation()) items.push({ id: 'unsupported', kind: 'notice', label: t('child.voice.local.nativeOnly') })
  else {
    if (error || failed) items.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: t(failed === 'open' ? 'child.voice.local.nativeFailed' : 'child.voice.local.failed') })
    if (!status) items.push({ id: 'checking', kind: 'loading', label: t('child.voice.local.checking') })
    else if (status.phase === 'unsupported') items.push({ id: 'unsupported', kind: 'notice',
      label: t('child.voice.local.unsupported') })
    else if (status.phase === 'missing' || status.phase === 'error') {
      items.push({ id: 'description', kind: 'notice', label: t('child.voice.local.description') })
      if (status.phase === 'error') items.push({ id: 'setup', kind: 'notice', tone: 'danger',
        label: t('child.voice.local.setupFailed') })
      items.push({ id: 'download', kind: 'button', primary: true, disabled: pending,
        label: t(status.phase === 'error' ? 'child.voice.local.retry' : 'child.voice.local.download'),
        run: () => void act('download') })
    } else if (status.phase === 'ready') items.push(
      { id: 'ready', kind: 'notice', label: t(status.enabled ? 'child.voice.local.ready' : 'child.voice.local.disabled') },
      { id: 'enable', kind: 'button', disabled: pending, run: () => void act('enable'),
        label: t(status.enabled ? 'child.voice.local.disable' : 'child.voice.local.enable') })
    else items.push({ id: 'progress', kind: 'row', detail: t('child.voice.local.keepDownloading'),
      label: status.phase === 'checking' ? t('child.voice.local.checking') : t('child.voice.local.progress', {
        percent: Math.floor(status.downloadedBytes / Math.max(status.totalBytes, 1) * 100),
      }) })
    if (hasNativeDictationControls()) items.push({ id: 'history', kind: 'row', label: t('child.voice.local.historyTitle'),
      detail: t('child.voice.local.openNative'), run: pending ? undefined : () => void act('open') })
  }
  return <AdminContent title={title} items={items} publish={publish} />
}
