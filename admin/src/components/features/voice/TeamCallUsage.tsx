import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTelephoneUsage } from '../../../facades/voice/telephone-calls'
import { useFullTeamRoster } from '../../../facades/users/team-members'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { DataTable } from '../../shared/DataTable'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'

const connectedTime = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`
}

/** Team totals disclose usage to managers without opening personal call details. */
export const TeamCallUsage = () => {
  const { t, i18n } = useTranslation('sms')
  const { me } = useAuthSession()
  const [month, setMonth] = useState(() => {
    const today = new Date()
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  })
  const usage = useTelephoneUsage(month, Boolean(me?.context.teamId))
  const roster = useFullTeamRoster(me?.context.teamId ?? null, 'all', Boolean(usage.data?.people.length))
  const people = new Map(roster.data?.map(person => [person.uoaSub, person.displayName ?? person.uoaSub]) ?? [])
  const format = new Intl.NumberFormat(i18n.resolvedLanguage || 'en-GB')
  return <div className="space-y-5">
    <div className="max-w-48"><FormField id="call-usage-month" label={t('callUsageMonth')}>
      <Input type="month" value={month} onChange={event => setMonth(event.target.value)} />
    </FormField></div>
    {usage.isError ? <p role="alert">{t('callUsageFailed')}</p> : <DataTable
      label={t('callUsageTitle')} layout="fixed" expandable={false}
      loading={usage.isPending} rows={usage.data?.people ?? []}
      rowKey={row => row.subject ?? 'outside'} empty={t('callUsageEmpty')} columns={[
        { key: 'person', header: t('callUsagePerson'), render: row => <div>
          <p>{row.subject ? people.get(row.subject) ?? t('memberUnavailable') + ' · ' + row.subject.slice(-6)
            : t('callUsageOutside')}</p>
          <div className="mt-1 text-xs text-[color:var(--tx2)] sm:hidden">
            <p>{t('callUsageCount')}: {format.format(row.calls)}</p>
            <p>{t('callUsageDuration')}: {connectedTime(row.connectedSeconds)}</p>
            <p>{t('callUsageBilledMinutes', { minutes: format.format(row.billedMinutes) })}</p>
            <p>{t('callUsageCredits')}: {row.phoneCredits}</p>
            {row.unsettledCalls ? <p>{t('callUsagePending', { count: row.unsettledCalls })}</p> : null}
          </div>
        </div> },
        { key: 'calls', header: t('callUsageCount'), secondary: true,
          render: row => format.format(row.calls) },
        { key: 'time', header: t('callUsageDuration'), secondary: true,
          render: row => <div>{connectedTime(row.connectedSeconds)}
            <p className="text-xs text-[color:var(--tx2)]">{t('callUsageBilledMinutes', {
              minutes: format.format(row.billedMinutes),
            })}</p></div> },
        { key: 'credits', header: t('callUsageCredits'), secondary: true,
          render: row => <div>{row.phoneCredits}
            {row.unsettledCalls ? <p className="text-xs text-[color:var(--tx2)]">
              {t('callUsagePending', { count: row.unsettledCalls })}</p> : null}</div> },
      ]} />}
    <p className="text-xs text-[color:var(--tx2)]">{t('callUsageModelCharges')}</p>
  </div>
}
