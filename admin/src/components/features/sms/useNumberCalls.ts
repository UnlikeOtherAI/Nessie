import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { useEndTelephoneCall, useStartTelephoneCall,
  useTelephoneCalls, useTransferTelephoneCall } from '../../../facades/voice/telephone-calls'
import { useFullTeamRoster } from '../../../facades/users/team-members'

export const E164 = /^\+[1-9][0-9]{6,14}$/

export function useNumberCalls(number: SmsNumber) {
  const { t, i18n } = useTranslation('sms')
  const calls = useTelephoneCalls(number.canManage)
  const forNumber = calls.data?.calls.filter(call => call.fromNumber === number.number
    || call.toNumber === number.number) ?? []
  const roster = useFullTeamRoster(number.teamId, 'all', number.canManage
    && forNumber.some(call => Boolean(call.participantSubject)))
  const names = new Map(roster.data?.map(person => [person.uoaSub, person.displayName ?? person.uoaSub]) ?? [])
  const start = useStartTelephoneCall()
  const end = useEndTelephoneCall()
  const transfer = useTransferTelephoneCall()
  const [destination, setDestination] = useState('')
  const [generation, reset] = useState(0)
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())
  const [transferCallId, setTransferCallId] = useState<string | null>(null)
  const [transferTo, setTransferTo] = useState('')
  const [transferKey, setTransferKey] = useState(() => crypto.randomUUID())
  const [historyCallId, setHistoryCallId] = useState<string | null>(null)
  const date = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage || 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(value))
  const canStart = number.canManage && number.voiceAllowed && ['active', 'setup'].includes(number.status)
  const place = (input: string) => {
    const to = input.trim()
    if (!canStart || !E164.test(to) || start.isPending) return
    start.mutate({ numberId: number.id, to, idempotencyKey }, {
      onSuccess: () => { reset(value => value + 1); setDestination(''); setIdempotencyKey(crypto.randomUUID()) },
    })
  }
  const forward = (input: string) => {
    const to = input.trim()
    const call = forNumber.find(row => row.id === transferCallId)
    if (!number.canManage || !call || call.endedAt || call.status !== 'in-progress' || call.transfer
      || !E164.test(to) || transfer.isPending) return
    transfer.mutate({ callId: call.id, to, idempotencyKey: transferKey }, {
      onSuccess: () => { setTransferCallId(null); setTransferTo(''); setTransferKey(crypto.randomUUID()) },
    })
  }
  return { t, calls, forNumber, names, start, end, transfer, destination, setDestination, transferCallId,
    setTransferCallId, transferTo, setTransferTo,
      historyCallId, setHistoryCallId, date, canStart, place, forward, generation }
}
