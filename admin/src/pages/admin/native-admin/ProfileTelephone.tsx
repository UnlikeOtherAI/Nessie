import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { telephoneCallStatusLabel } from '../../../components/features/voice/telephone-call-status'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useTelephoneProfile } from '../../settings/TelephoneProfileSection'
import type { AccountFrame } from './AccountSection'
import { useAdminList } from './AdminContent'
import { useCallHistorySheet } from './NumberCalls'

type Telephone = ReturnType<typeof useTelephoneProfile>

function numberControls(model: Telephone): AdminItem[] {
  const { t, query, phone, busy, latest, errorKey, saveNumber, needsVerification, challengeId, verifyCode,
    numberError, codeError, save, remove, send, visibility } = model
  const items: AdminItem[] = []
  if (phone?.number) items.push({ id: 'current-number', kind: 'row', label: t('telephone.number'),
    detail: phone.number, meta: phone.verifiedAt ? t('telephone.verified') : undefined })
  if (phone?.pendingNumber && phone.pendingNumber !== phone.number) {
    items.push({ id: 'pending-number', kind: 'row', label: t('telephone.pending'), detail: phone.pendingNumber,
      meta: phone.number ? t('telephone.pendingHint') : undefined })
  }
  const target = phone?.pendingNumber ?? phone?.number
  const id = 'new-number-' + (save.isSuccess ? save.submittedAt : 0)
  items.push({ id, kind: 'field', form: 'number', label: t(target ? 'telephone.change' : 'telephone.add'),
    value: '', placeholder: '+44…', error: numberError, disabled: busy, limit: 32 },
  { id: 'save-number', kind: 'submit', form: 'number', label: t('telephone.save'),
    disabled: busy, run: values => saveNumber(values[id]!) })
  if (target) items.push({ id: 'remove-number', kind: 'button', label: t('common.remove'), danger: true,
    disabled: busy, run: () => remove.mutate() })
  if (phone?.number) items.push({ id: 'colleagues', kind: 'switchRow', label: t('telephone.colleagueVisibility'),
    checked: phone.visibility === 'team', run: busy ? undefined : () => visibility.mutate(phone.visibility !== 'team') })
  if (needsVerification && target) {
    if (query.data?.canVerify) items.push({ id: 'send-code', kind: 'button', label: t('telephone.verifyButton'),
      disabled: busy, run: () => send.mutate(target) })
    else items.push({ id: 'no-sender', kind: 'notice', label: t('telephone.noSender') })
  }
  if (challengeId) items.push({ id: 'code', kind: 'secret', form: 'verify', required: true,
    label: t('telephone.code'), limit: 6, error: codeError, disabled: busy },
  { id: 'verify', kind: 'submit', form: 'verify', label: t('telephone.confirm'), primary: true,
    disabled: busy, run: fields => verifyCode(fields.code!) })
  if (latest.isError) items.push({ id: 'number-error', kind: 'notice', tone: 'danger', label: t(errorKey) })
  return items
}

export function ProfileTelephone({ children, ...frame }: AccountFrame & {
  children: (next: AccountFrame) => ReactElement
}) {
  const model = useTelephoneProfile()
  const { calls, query } = model
  const { t, i18n } = useTranslation('sms')
  const { state } = useAdminList()
  const [selected, select] = useState<string>()
  const date = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value))
  const pending = state(query, model.t('telephone.loadFailed'), 'number-')
  const progress = state(calls, t('callsLoadFailed'), 'calls-')
  const active = !pending && !progress && calls.data?.calls.find(call => call.id === selected && call.historyAvailable)
  const sheet = useCallHistorySheet(active ? active.id : undefined, date, () => select(undefined))
  const items: AdminItem[] = [...frame.items, { id: 'telephone', kind: 'row', label: model.t('telephone.title') }]
  if (pending) items.push(...pending)
  else {
    items.push(...numberControls(model), { id: 'calls', kind: 'row', label: t('myCalls') })
    if (progress) items.push(...progress)
    else if (!calls.data?.calls.length) items.push({ id: 'no-calls', kind: 'empty', label: t('noCalls') })
    else calls.data.calls.forEach((call, index) => {
      const id = 'personal-call-' + index
      items.push({ id, kind: 'row', label: call.direction === 'inbound' ? call.fromNumber : call.toNumber,
        detail: date(call.createdAt), meta: telephoneCallStatusLabel(t, call) })
      if (call.historyAvailable) items.push({ id: id + '-history', kind: 'button',
        label: t('callHistory'), run: () => select(call.id) })
    })
  }
  return children({ ...frame, items, sheet })
}
