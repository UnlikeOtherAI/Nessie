import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PushProvider } from '@nessie/schemas'
import { useDeletePushCredential, usePushStatus, useTestPush } from '../../../facades/platform-push/hooks'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useLocalization } from '../../../providers/LocalizationProvider'
import { AdminContent, useAdminList } from './AdminContent'

type Feedback = 'saved' | 'tested' | 'testFailed' | 'removed' | 'removeFailed'
type PushSheet = { provider: PushProvider; action: 'edit' | 'remove' }

export default function PushCredentials({ publish }: AdminPublisher) {
  const { t, i18n } = useTranslation('settings')
  const { state } = useAdminList()
  const { language } = useLocalization()
  const query = usePushStatus()
  const test = useTestPush()
  const remove = useDeletePushCredential()
  const [dialog, show] = useState<PushSheet>()
  const [feedback, report] = useState<Partial<Record<PushProvider, Feedback>>>({})
  const busy = test.isPending || remove.isPending
  const title = t('push.title')
  const progress = state(query)
  if (progress) return <AdminContent title={title} publish={publish} items={progress} />
  const items: AdminItem[] = []
  const name = (provider: PushProvider) => t(provider === 'apns' ? 'push.apple' : 'push.google')
  const result = (provider: PushProvider, outcome?: Feedback) => {
    report(current => ({ ...current, [provider]: outcome }))
  }
  const check = async (provider: PushProvider) => {
    result(provider)
    const success = await test.mutateAsync({ provider, locale: language })
      .then(response => response.ok).catch(() => false)
    result(provider, success ? 'tested' : 'testFailed')
  }
  const erase = async (provider: PushProvider) => {
    const success = await remove.mutateAsync(provider).then(response => response.ok).catch(() => false)
    show(undefined)
    result(provider, success ? 'removed' : 'removeFailed')
  }
  for (const provider of ['apns', 'fcm'] as const) {
    const data = query.data?.[provider]
    const details: string[] = []
    if (data?.configured) {
      const add = (label: string, value: string) => details.push(label + ' · ' + value)
      if ('keyId' in data) {
        add(t('push.keyId'), data.keyId)
        add(t('push.teamId'), data.teamId)
        add(t('push.topic'), data.topic)
        add(t('push.environment'), t(`push.environments.${data.environment}`))
      } else {
        add(t('push.projectId'), data.projectId)
        add(t('push.clientEmail'), data.clientEmail)
      }
      add(t('push.updated'), new Date(data.updatedAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language))
    }
    items.push({ id: provider, kind: 'row', label: name(provider), detail: details.join('\n'),
      meta: data?.configured ? t('push.configured') : undefined,
      run: busy ? undefined : () => { result(provider); show({ provider, action: 'edit' }) } })
    const message = feedback[provider]
    if (message) items.push({ id: provider + '-feedback', kind: 'notice',
      tone: message === 'testFailed' || message === 'removeFailed' ? 'danger' : 'success',
      label: t(`push.feedback.${message}`) })
    if (data?.configured) items.push(
      { id: provider + '-test', kind: 'button', disabled: busy, run: () => void check(provider),
        label: t(provider === 'apns' ? 'push.sendTest' : 'push.validate') },
      { id: provider + '-remove', kind: 'button', disabled: busy, label: t('common.remove'), danger: true,
        run: () => { result(provider); show({ provider, action: 'remove' }) } })
  }
  let sheet: AdminSheet | undefined
  if (dialog) {
    const { provider } = dialog
    const apple = provider === 'apns'
    const close = () => { if (!busy) show(undefined) }
    const cancel: AdminItem = { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: close }
    if (dialog.action === 'edit') {
      sheet = { title: name(provider), close, items: [
        { id: provider, kind: 'pushUpload', label: t(apple ? 'push.signingKey' : 'push.serviceAccount'),
          words: {
            file: t('push.fileRequired'), keyId: t('push.keyId'), teamId: t('push.teamId'),
            teamRequired: t('push.teamIdRequired'), topic: t('push.bundleId'), topicRequired: t('push.bundleIdRequired'),
            environment: t('push.environment'), production: t('push.environments.production'),
            sandbox: t('push.environments.sandbox'),
          }, submit: t('push.save'), progress: t('common.saving'), error: t('push.feedback.saveFailed'),
          run: () => { close(); result(provider, 'saved'); void query.refetch() } }, cancel,
      ] }
    } else {
      sheet = { title: t(apple ? 'push.removeApnsTitle' : 'push.removeFcmTitle'), close, items: [
        { id: 'warning', kind: 'notice', tone: 'warning', label: t(apple ? 'push.removeApnsBody' : 'push.removeFcmBody') },
        { id: 'confirm', kind: 'button', danger: true, primary: true, disabled: busy,
          label: t('common.remove'), run: () => void erase(provider) }, cancel,
      ] }
    }
  }
  return <AdminContent title={title} items={items} sheet={sheet} publish={publish} />
}
