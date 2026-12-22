import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMyBrowserLogins } from '../../../facades/browser-cloud/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useKelpieControl, useKelpieDevices, useKelpieJobs } from '../../../facades/kelpie/hooks'
import { useNativeKelpieAvailable } from '../../../hooks/useNativeKelpieAvailable'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { requestOpenNativeKelpie } from '../../../lib/native-kelpie'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { BrowserHome } from './BrowserHome'

function useBrowserLogins() {
  const { t: browserT, i18n } = useTranslation('browserCloud')
  const logins = useMyBrowserLogins()
  const { state } = useAdminList()
  const items = state(logins, browserT('cloud.accountsLoadFailed'), 'logins-') ?? []
  const rows = logins.data?.logins ?? []
  if (rows.length) items.push({ id: 'logins', kind: 'row', label: browserT('agent.lastState'),
    detail: browserT('agent.loginsDescription') })
  for (const row of rows) items.push({ id: 'login-' + row.id, kind: 'row', label: row.serviceHint,
    detail: browserT(row.session === 'team' ? 'agent.loginTeam' : 'agent.loginPersonal'),
    meta: new Date(row.createdAt).toLocaleDateString(i18n.resolvedLanguage) })
  return items
}

export function PersonalBrowsers({ accounts, teamId, ...frame }: AccountFrame & {
  accounts: AdminItem[]; teamId: string | null
}) {
  const { t } = useTranslation('kelpie')
  const { state } = useAdminList()
  const available = useNativeKelpieAvailable()
  const [opening, setOpening] = useState(false)
  const [failed, fail] = useState(false)
  const [selected, select] = useState<string>()
  const devices = useKelpieDevices()
  const jobs = useKelpieJobs()
  const control = useKelpieControl()
  const logins = useBrowserLogins()
  const busy = control.isPending
  const named = devices.data?.find(device => device.id === selected && device.status !== 'revoked')
  const close = () => { if (!busy) select(undefined) }
  const error: AdminItem[] = control.error ? [{ id: 'action-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(control.error, t('actionFailed')) }] : []
  const items: AdminItem[] = [...frame.items, { id: 'kelpie', kind: 'row', label: t('browsers'),
    detail: t(available ? 'nativeIntro' : 'intro') }]
  if (available) items.push({ id: 'open', kind: 'button', label: t(opening ? 'openingBrowser' : 'openBrowser'),
    disabled: opening, run: () => {
      fail(false); setOpening(true)
      void requestOpenNativeKelpie().catch(() => fail(true)).finally(() => setOpening(false))
    } })
  if (failed) items.push({ id: 'open-failed', kind: 'notice', tone: 'danger', label: t('openFailed') })
  if (!named) items.push(...error)
  const pending = state(devices, t('loadFailed'), 'devices-')
  if (pending) items.push(...pending)
  else if (!devices.data?.length) items.push({ id: 'no-devices', kind: 'empty', label: t(available ? 'nativeEmpty' : 'empty') })
  else for (const device of devices.data) {
    const allow = device.status === 'revoked'
    items.push({ id: 'device-' + device.id, kind: 'row', label: device.label, meta: t('status.' + device.status),
      detail: [t('platform.' + device.platform), t(device.modelReady ? 'aiReady'
        : device.modelInstalled ? 'aiLoading' : 'aiAbsent')].join(' · '),
      choices: busy ? undefined : [{ id: allow ? 'allow' : 'disconnect', danger: !allow,
        label: t(allow ? 'allowNamed' : 'disconnectNamed', { name: device.label }),
        run: () => {
          control.reset()
          if (allow) control.mutate({ kind: 'allow', id: device.id })
          else select(device.id)
        } }] })
  }
  items.push({ id: 'activity', kind: 'row', label: t('activity') })
  const loading = state(jobs, t('loadFailed'), 'jobs-')
  if (loading) items.push(...loading)
  else if (!jobs.data?.length) items.push({ id: 'no-jobs', kind: 'empty', label: t('noActivity') })
  else for (const job of jobs.data) {
    const active = ['queued', 'accepted', 'progress'].includes(job.state)
    const name = t('operation.' + job.operation)
    items.push({ id: 'job-' + job.id, kind: 'row', label: name,
      detail: devices.data?.find(device => device.id === job.deviceId)?.label ?? t('browser'),
      meta: t(active && job.cancelling ? 'stopping' : 'jobState.' + job.state),
      choices: !active || busy || job.cancelling ? undefined : [{ id: 'stop', label: t('stopNamed', { name }),
        run: () => control.mutate({ kind: 'stop', id: job.id }) }] })
  }
  items.push(...accounts, ...logins)
  const screen: AccountFrame = { ...frame, items }
  if (named) screen.sheet = { title: t('disconnectNamed', { name: named.label }), close, items: [
    { id: 'warning', kind: 'notice', label: t('disconnectBody') }, ...error,
    { id: 'confirm', kind: 'button', label: t('disconnect'), disabled: busy, danger: true,
      run: () => control.mutate({ kind: 'revoke', id: named.id }, { onSuccess: () => select(undefined) }) },
    { id: 'cancel', kind: 'button', label: t('cancel'), disabled: busy, run: close },
  ] }
  return accounts.length ? <AdminContent {...screen} /> : <BrowserHome {...screen} levels={[{ scope: 'user', teamId }]} />
}
