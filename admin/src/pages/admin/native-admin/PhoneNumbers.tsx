import { SMS_PROVIDER_SETTINGS } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsSuperAdmin } from '../../../facades/auth/hooks'
import type { SmsApplication, SmsNumber } from '../../../facades/sms/contracts'
import { smsCountryName, smsNumberListed } from '../../../facades/sms/display'
import type { AdminItem, AdminPublisher, AdminScreen, AdminSheet } from '../../../lib/native-admin-presentation'
import { smsApplicationCancellable, useApplicationCancellation } from '../../../components/features/sms/useApplicationCancellation'
import { useNumbersHome } from '../../../components/features/sms/useNumbersHome'
import { connectedTime, useCallUsage } from '../../../components/features/voice/useCallUsage'
import { AdminContent, useAdminList } from './AdminContent'

type Frame = AdminScreen & AdminPublisher

export function usePhoneCopy() {
  const { t, i18n } = useTranslation('sms')
  const operator = useIsSuperAdmin()
  const country = (code: string) => smsCountryName(code, i18n.resolvedLanguage)
  const owner = (number: SmsNumber) => number.personalOwnerSubject
    ? t('numberPersonalOwner', { name: number.personalOwnerName ?? t('memberUnavailable') }) : t('numberTeamOwner')
  const unconfigured = (team: boolean): AdminItem => {
    if (team || !operator) return { id: 'unconfigured', kind: 'empty',
      label: t(team ? 'notConfigured.team' : 'notConfigured.client') }
    return { id: 'unconfigured', kind: 'empty', label: t('notConfigured.title'),
      detail: [t('notConfigured.body'), t('notConfigured.settingsLead'), ...Object.values(SMS_PROVIDER_SETTINGS),
        t('notConfigured.guide', { path: 'docs/deployment/configuration.md' })].join('\n') }
  }
  return { country, owner, unconfigured }
}

export default function PhoneNumbers({ publish }: AdminPublisher) {
  const { t, status, tabs, tab, setTab, navigate, canManage, configured, directory } = useNumbersHome()
  const { country, owner, unconfigured } = usePhoneCopy()
  const { state } = useAdminList()
  const [selected, select] = useState<string | null>(null)
  const title = t('phoneNumbers')
  const items: AdminItem[] = []
  const screen = { title, items, publish }
  const loading = state(status, t('loadFailed'))
  if (!canManage) items.push({ id: 'denied', kind: 'empty', label: t('adminRequired') })
  else if (loading) items.push(...loading)
  else if (!configured) items.push(unconfigured(false))
  else {
    items.push({ id: 'tab', kind: 'tabs', label: t('numberSections'), selected: tab,
      choices: tabs.map(value => ({ id: value, label: t(value), run: () => setTab(value) })) },
    { id: 'add', kind: 'button', primary: true, label: t('addNumber'),
      run: () => void navigate('/admin/phone-numbers/new') })
    if (tab === 'calls') return <CallUsage {...screen} />
    const pending = state(directory, t('loadFailed'))
    if (pending) items.push(...pending)
    else if (tab === 'numbers') {
      const numbers = directory.data?.numbers.filter(smsNumberListed) ?? []
      if (!numbers.length) items.push({ id: 'empty', kind: 'empty', label: t('noNumbers') })
      numbers.forEach((row, index) => items.push({ id: 'number-' + index, kind: 'row', label: row.name,
        detail: [row.name !== row.number && row.number, country(row.country), row.businessName,
          row.teamName ?? t('unassigned'), owner(row)].filter(Boolean).join(' · '), meta: t(`status.${row.status}`),
        run: () => void navigate('/admin/phone-numbers/' + row.id) }))
    } else {
      const applications = directory.data?.applications ?? []
      if (!applications.length) items.push({ id: 'empty', kind: 'empty', label: t('noApplications') })
      applications.forEach((row, index) => items.push({ id: 'application-' + index, kind: 'row',
        label: country(row.country) + ' · ' + t(`rentalType.${row.numberType}`),
        detail: directory.data?.businesses.find(b => b.id === row.businessId)?.name || t('businessDetailsNeeded'),
        meta: t(`status.${row.status}`), run: () => void navigate('/admin/phone-numbers/applications/' + row.id),
        choices: smsApplicationCancellable(row) ? [{ id: 'cancel', label: t('cancelApplication'),
          danger: true, run: () => select(row.id) }] : undefined }))
      const application = applications.find(row => row.id === selected)
      if (application && smsApplicationCancellable(application)) return <CancelApplication {...screen}
        key={application.id} application={application} close={() => select(null)} />
    }
  }
  items.push({ id: 'help', kind: 'row', label: t('howItWorks'), detail: t('help.numbers') })
  return <AdminContent {...screen} />
}

export function CancelApplication({ application, close, ...screen }: Frame & {
  application: SmsApplication; close: () => void
}) {
  const { t, message, error, pending, dismiss, cancel } = useApplicationCancellation(application, close)
  const items: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: message }]
  if (error) items.push({ id: 'refusal', kind: 'notice', tone: 'danger',
    label: typeof error === 'string' ? error : [error.message, error.code && t('errors.codeLabel', { code: error.code })]
      .filter(Boolean).join('\n') })
  items.push({ id: 'confirm', kind: 'button', label: t('cancelApplication'), disabled: pending, danger: true, run: cancel },
    { id: 'keep', kind: 'button', label: t('keepApplication'), disabled: pending, run: dismiss })
  const sheet: AdminSheet = { title: t('cancelApplication'), items, close: dismiss }
  return <AdminContent {...screen} sheet={sheet} />
}

function CallUsage(screen: Frame) {
  const { t, i18n, month, setMonth, usage, people, format } = useCallUsage()
  const { state } = useAdminList()
  const items = [...screen.items]
  const dates = new Intl.DateTimeFormat(i18n.resolvedLanguage, { year: 'numeric', month: 'long' })
  // Re-centre the month menu on each choice so older bills remain reachable.
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(-2)) - 1
  const choices = Array.from({ length: 25 }, (_, offset) => {
    const date = new Date(year, index + 12 - offset, 1)
    const id = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0')
    return { id, label: dates.format(date), run: () => setMonth(id) }
  })
  items.push({ id: 'month', kind: 'select', label: t('callUsageMonth'), selected: month, choices })
  const pending = state(usage, t('callUsageFailed'))
  if (pending) items.push(...pending)
  else if (!usage.data?.people.length) items.push({ id: 'empty', kind: 'empty', label: t('callUsageEmpty') })
  else usage.data.people.forEach((row, position) => {
    const label = row.subject ? people.get(row.subject) ?? t('memberUnavailable') + ' · ' + row.subject.slice(-6)
      : t('callUsageOutside')
    items.push({ id: 'caller-' + position, kind: 'row', label,
      detail: [t('callUsageCount') + ' ' + format.format(row.calls), t('callUsageDuration') + ' ' + connectedTime(row.connectedSeconds),
        t('callUsageBilledMinutes', { minutes: format.format(row.billedMinutes) }),
        t('callUsageCredits') + ' ' + row.phoneCredits, !!row.unsettledCalls && t('callUsagePending', { count: row.unsettledCalls })]
        .filter(Boolean).join('\n') })
  })
  items.push({ id: 'cost', kind: 'notice', label: t('callUsageModelCharges') },
    { id: 'help', kind: 'row', label: t('howItWorks'), detail: t('help.numbers') })
  return <AdminContent {...screen} items={items} />
}
