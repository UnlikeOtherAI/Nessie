import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSmsPrepaid } from '../../../facades/sms/prepaid'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'

export function usePrepaidForm(number: SmsNumber) {
  const { t } = useTranslation('sms')
  const { t: commonT } = useTranslation('common')
  const status = useSmsPrepaid(number.teamId!, number.id)
  const action = useSmsAction()
  const check = useSmsAction()
  const busy = action.isPending || check.isPending
  const [credits, setCredits] = useState('')
  const [attempt, setAttempt] = useState<{ signature: string; key: string }>()
  const [attempted, setAttempted] = useState(false)
  const [saved, setSaved] = useState(false)
  const isValid = (value: string) => /^(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)$/.test(value) && value.length <= 80
  const valid = isValid(credits)
  const [generation, reset] = useState(0)
  const reserve = (credits: string) => {
    setCredits(credits)
    setAttempted(true)
    if (!isValid(credits) || busy || !number.canManage || !number.teamId || !status.data || status.data.incoming === 'retired') return
    const signature = JSON.stringify({ credits, revision: number.revision, agentId: number.agentId })
    const key = attempt?.signature === signature ? attempt.key : crypto.randomUUID()
    setAttempt({ signature, key })
    setSaved(false)
    action.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id + '/prepaid',
      body: { revision: number.revision, idempotencyKey: key, reserveCredits: credits,
        authorizeAgent: false } }, { onSuccess: () => {
      setCredits(''); setAttempt(undefined); setAttempted(false); setSaved(true); reset(current => current + 1)
    } })
  }
  return { t, commonT, status, action, check, busy, credits, setCredits, attempted, saved,
    setSaved, valid, reserve, generation }
}
