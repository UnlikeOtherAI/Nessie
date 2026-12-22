import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTelephoneCallHistory } from '../../../facades/voice/telephone-calls'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { E164, useNumberCalls } from '../../../components/features/sms/useNumberCalls'
import { telephoneCallStatusLabel } from '../../../components/features/voice/telephone-call-status'
import { connectedTime } from '../../../components/features/voice/useCallUsage'
import { AdminContent, useAdminList } from './AdminContent'
import type { NumberPage } from './NumberRouting'
import { NumberPrepaid } from './NumberPrepaid'

export function useCallHistorySheet(current: string | undefined, date: (value: string) => string, close: () => void) {
  const { t } = useTranslation('sms')
  const { state } = useAdminList()
  const history = useTelephoneCallHistory(current ?? null)
  if (current) {
    const body: AdminItem[] = [{ id: 'scope', kind: 'notice', label: t('callHistoryScope') }]
    const pending = state(history, t('callHistoryFailed'))
    if (pending) body.push(...pending)
    else if (history.data?.id === current) {
      if (!history.data.entries.length) body.push({ id: 'empty', kind: 'empty', label: t('callHistoryEmpty') })
      history.data.entries.forEach((entry, index) => body.push({ id: 'entry-' + index, kind: 'row',
        label: entry.text, meta: date(entry.receivedAt) }))
      if (history.data.truncated) body.push({ id: 'truncated', kind: 'notice', label: t('callHistoryTruncated') })
    }
    return { title: t('callHistory'), items: body, close }
  }
}

export function NumberCalls({ number, ...screen }: NumberPage) {
  const { state } = useAdminList()
  const model = useNumberCalls(number)
  const { t, calls, names, forNumber, start, end, transfer, date, historyCallId, setHistoryCallId,
    transferCallId, setTransferCallId, transferTo, setTransferTo, destination, setDestination } = model
  const current = forNumber.find(call => call.id === historyCallId && call.historyAvailable)
  const active = forNumber.find(call => call.id === transferCallId && !call.endedAt && call.status === 'in-progress' && !call.transfer)
  const historySheet = useCallHistorySheet(current?.id, date, () => setHistoryCallId(null))
  const items: AdminItem[] = [...screen.items, { id: 'calls', kind: 'row', label: t('callsTitle') }]
  let sheet = screen.sheet
  if (!number.voiceAllowed) items.push({ id: 'choose', kind: 'notice', label: t('callSelectResponder') })
  if (model.canStart) {
    const id = 'to-' + model.generation
    items.push({ id, kind: 'field', form: 'dial', label: t('callDestination'), detail: t('domesticCallsOnly'),
      placeholder: '+44…', value: destination, limit: 30, run: values => setDestination(values[id] ?? '') },
    { id: 'dial', kind: 'submit', form: 'dial', primary: true, label: t('placeCall'),
      disabled: !E164.test(destination.trim()) || start.isPending, run: values => model.place(values[id] ?? '') })
  }
  if (start.isError) items.push({ id: 'start-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(start.error, t('callStartFailed')) })
  if (end.isError) items.push({ id: 'end-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(end.error, t('callEndFailed')) })
  const loading = state(calls, t('callsLoadFailed'), 'calls-')
  if (loading) items.push(...loading)
  else if (!forNumber.length) items.push({ id: 'no-calls', kind: 'empty', label: t('noCalls') })
  else forNumber.forEach((call, index) => {
    const id = 'call-' + index
    const participant = call.participantSubject ? names.get(call.participantSubject) ?? t('memberUnavailable') : t('callUsageOutside')
    items.push({ id, kind: 'row', label: call.direction === 'inbound' ? call.fromNumber : call.toNumber,
      meta: telephoneCallStatusLabel(t, call),
      detail: [date(call.createdAt), t('callParticipant') + ' ' + participant,
        t('callDuration') + ' ' + (call.durationSeconds === null ? '—' : connectedTime(call.durationSeconds)),
        t('callCredits') + ' ' + (call.consumedCredits ?? '—'),
        call.transfer && t('callTransferredTo', { number: call.transfer.to })].filter(Boolean).join('\n') })
    if (!call.endedAt && ['initiated', 'ringing', 'in-progress'].includes(call.status)) {
      items.push({ id: id + '-end', kind: 'button', label: t('endCall'), danger: true, disabled: end.isPending,
        run: () => end.mutate(call.id) })
    }
    if (!call.endedAt && call.status === 'in-progress' && !call.transfer) {
      items.push({ id: id + '-transfer', kind: 'button', label: t('transferCall'),
        run: () => { setTransferCallId(call.id); setTransferTo(''); transfer.reset() } })
    }
    if (call.historyAvailable) items.push({ id: id + '-history', kind: 'button',
      label: t('callHistory'), run: () => setHistoryCallId(call.id) })
  })
  if (historySheet) sheet = historySheet
  if (active) {
    const close = () => { if (!transfer.isPending) setTransferCallId(null) }
    const body: AdminItem[] = [{ id: 'target', kind: 'field', form: 'transfer', value: transferTo, limit: 30,
      label: t('callTransferDestination'), placeholder: '+44…', run: values => setTransferTo(values.target ?? '') }]
    if (transfer.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(transfer.error, t('callTransferFailed')) })
    body.push({ id: 'transfer', kind: 'submit', form: 'transfer', primary: true, label: t('transferCall'),
      disabled: transfer.isPending || !E164.test(transferTo.trim()), run: values => model.forward(values.target ?? '') },
    { id: 'cancel', kind: 'button', disabled: transfer.isPending, label: t('cancelTransfer'), run: close })
    sheet = { title: t('transferCall'), close, items: body }
  }
  if (number.smsCapable && number.teamId) {
    return <NumberPrepaid {...screen} items={items} number={number} sheet={sheet} />
  }
  return <AdminContent {...screen} items={items} sheet={sheet} />
}
