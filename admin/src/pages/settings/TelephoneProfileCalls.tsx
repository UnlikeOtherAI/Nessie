import { Skeleton } from '../../components/primitives/Skeleton'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TelephoneCallHistory } from '../../components/features/voice/TelephoneCallHistory'
import { telephoneCallStatusLabel } from '../../components/features/voice/telephone-call-status'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import type { useTelephoneCalls } from '../../facades/voice/telephone-calls'

/** A verified participant can reach their own call history without number-manager access. */
export const TelephoneProfileCalls = ({ calls }: { calls: ReturnType<typeof useTelephoneCalls> }) => {
  const { t, i18n } = useTranslation('sms')
  const [historyCallId, setHistoryCallId] = useState<string | null>(null)
  const date = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value))
  return <SettingsGroup title={t('myCalls')}>
    <SettingsRow title={t('callsTitle')} layout="stacked">
      <div className="w-full min-w-0 space-y-3">
        {calls.isPending ? <Skeleton label={t('callHistoryLoading')} variant="list" /> : null}
        {calls.isError ? <p role="alert">{t('callsLoadFailed')}</p> : null}
        {calls.data?.calls.length === 0 ? <p>{t('noCalls')}</p> : null}
        {calls.data?.calls.map(call => <div className="flex flex-wrap items-center gap-2 py-1" key={call.id}>
          <span>{call.direction === 'inbound' ? call.fromNumber : call.toNumber}
            {' · '}{date(call.createdAt)}</span>
          <span className="text-xs text-[color:var(--tx2)]">
            {telephoneCallStatusLabel(t, call)}</span>
          {call.historyAvailable ? <button className="admin-button admin-button-secondary" type="button"
            onClick={() => setHistoryCallId(historyCallId === call.id ? null : call.id)}>
            {t('callHistory')}</button> : null}
        </div>)}
        <TelephoneCallHistory callId={historyCallId} />
      </div>
    </SettingsRow>
  </SettingsGroup>
}
