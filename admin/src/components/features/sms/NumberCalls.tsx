import type { SmsNumber } from '../../../facades/sms/contracts'
import { E164, useNumberCalls } from './useNumberCalls'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { DataTable } from '../../shared/DataTable'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { TelephoneCallHistory } from '../voice/TelephoneCallHistory'
import { telephoneCallStatusLabel } from '../voice/telephone-call-status'
export const NumberCalls = ({ number }: { number: SmsNumber }) => {
  const { t, calls, forNumber, names, start, end, transfer, destination, setDestination, transferCallId,
    setTransferCallId, transferTo, setTransferTo,
      historyCallId, setHistoryCallId, date, canStart, place, forward } = useNumberCalls(number)
  return <Section title={t('callsTitle')}>
    {!number.voiceAllowed ? <p className="text-sm text-[color:var(--tx2)]">
      {t('callSelectResponder')}
    </p> : null}
    {canStart ? (
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault()
        place(destination)
      }}>
        <FormField id="number-call-to" label={t('callDestination')}>
          <Input autoComplete="tel" onChange={(event) => setDestination(event.target.value)}
            placeholder="+44…" type="tel" value={destination} />
        </FormField>
        <button className="admin-button admin-button-primary" disabled={!E164.test(destination.trim())
          || start.isPending} type="submit">{t('placeCall')}</button>
      </form>
    ) : null}
    {canStart ? <p className="text-xs text-[color:var(--tx3)]">
      {t('domesticCallsOnly')}
    </p> : null}
    {start.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">
      {formErrorMessage(start.error, t('callStartFailed'))}
    </p> : null}
    {end.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">
      {formErrorMessage(end.error, t('callEndFailed'))}
    </p> : null}
    {transfer.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">
      {formErrorMessage(transfer.error, t('callTransferFailed'))}
    </p> : null}
    {calls.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">
      {t('callsLoadFailed')}
    </p> : <DataTable label={t('callsTitle')} expandable={false} layout="fixed"
      loading={calls.isPending} rows={forNumber} rowKey={call => call.id}
      empty={t('noCalls')} columns={[
        { key: 'number', header: t('callOtherNumber'), render: call => <div>
          <p>{call.direction === 'inbound' ? call.fromNumber : call.toNumber}</p>
          <p className="text-xs text-[color:var(--tx3)] sm:hidden">{telephoneCallStatusLabel(t, call)}</p>
          <div className="text-xs text-[color:var(--tx2)] sm:hidden">
            <p>{t('callParticipant')}: {call.participantSubject
              ? names.get(call.participantSubject) ?? t('memberUnavailable') : t('callUsageOutside')}</p>
            <p>{t('callDuration')}: {call.durationSeconds === null ? '—'
              : `${Math.floor(call.durationSeconds / 60)}:${String(call.durationSeconds % 60).padStart(2, '0')}`}</p>
            <p>{t('callCredits')}: {call.consumedCredits ?? '—'}</p>
          </div>
        </div> },
        { key: 'status', header: t('callState'), secondary: true,
          render: call => telephoneCallStatusLabel(t, call) },
        { key: 'time', header: t('callTime'), secondary: true,
          render: call => date(call.createdAt) },
        { key: 'participant', header: t('callParticipant'), secondary: true,
          render: call => call.participantSubject
            ? names.get(call.participantSubject) ?? t('memberUnavailable')
            : t('callUsageOutside') },
        { key: 'duration', header: t('callDuration'), secondary: true,
          render: call => call.durationSeconds === null ? '—'
            : `${Math.floor(call.durationSeconds / 60)}:${String(call.durationSeconds % 60).padStart(2, '0')}` },
        { key: 'credits', header: t('callCredits'), secondary: true,
          render: call => call.consumedCredits === null ? '—' : call.consumedCredits },
        { key: 'action', header: t('callAction'), render: call => <div className="flex flex-wrap gap-2">
          {!call.endedAt && ['initiated', 'ringing', 'in-progress'].includes(call.status)
            ? <button className="admin-button admin-button-secondary" disabled={end.isPending}
              onClick={() => end.mutate(call.id)} type="button">{t('endCall')}</button> : null}
          {!call.endedAt && call.status === 'in-progress' && !call.transfer
            ? <button className="admin-button admin-button-secondary"
              onClick={() => { setTransferCallId(call.id); setTransferTo('') }}
              type="button">{t('transferCall')}</button> : null}
          {call.transfer ? <span className="text-xs text-[color:var(--tx2)]">
            {t('callTransferredTo', { number: call.transfer.to })}</span> : null}
          {call.historyAvailable ? <button className="admin-button admin-button-secondary"
            onClick={() => setHistoryCallId(historyCallId === call.id ? null : call.id)}
            type="button">{t('callHistory')}</button> : null}
        </div> },
      ]} />}
    {transferCallId ? <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault()
      forward(transferTo)
    }}>
      <FormField id="call-transfer-to" label={t('callTransferDestination')}>
        <Input autoComplete="tel" onChange={event => setTransferTo(event.target.value)}
          placeholder="+44…" type="tel" value={transferTo} />
      </FormField>
      <button className="admin-button admin-button-primary" disabled={!E164.test(transferTo.trim())
        || transfer.isPending} type="submit">{t('transferCall')}</button>
      <button className="admin-button admin-button-secondary" onClick={() => setTransferCallId(null)}
        type="button">{t('cancelTransfer')}</button>
    </form> : null}
    <TelephoneCallHistory callId={historyCallId} />
  </Section>
}
