import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Section } from '../../shared/PageBody'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { useSmsPrepaid } from '../../../facades/sms/prepaid'
import { useSmsAction } from '../../../facades/sms/hooks'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { SmsError, SmsQuery } from './SmsPage'
import { isSmsCreditRefusal } from '../../../facades/sms/errors'
import { BillingRecoveryNotice } from '../billing/BillingRecoveryNotice'

export const TeamNumberPrepaid = ({ number }: { number: SmsNumber }) => {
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
  const valid = /^(?:[1-9]\d*(?:\.\d+)?|0\.\d*[1-9]\d*)$/.test(credits) && credits.length <= 80
  return <Section title={t('prepaid.title')} description={t('prepaid.explanation', { team: number.teamName })}>
    <SmsQuery query={status}>{() => <>
      <p>{t(`prepaid.incoming.${status.data!.incoming}`)}</p>
      {status.data?.incomingRecovery && status.data.incomingRecovery !== 'clear'
        && <p role="status">{t(`prepaid.recovery.${status.data.incomingRecovery}`)}</p>}
      {status.data?.reservedCredits != null && <p>{t('prepaid.reserved', { credits: status.data.reservedCredits })}</p>}
      <div><button type="button" className="admin-button admin-button-secondary"
        disabled={status.isFetching || busy} onClick={() => check.mutate({
          path: 'teams/' + number.teamId + '/numbers/' + number.id + '/prepaid/reconcile',
        })}>
        {t('checkStatus')}</button></div>
      <SmsError error={billingActionErrorMessage(check.error) ?? undefined} />
      {number.agentId && <p>{t(status.data?.outgoing === 'active'
        ? 'prepaid.agentActive' : 'prepaid.agentUnavailable')}</p>}
      {status.data?.incoming !== 'retired' && <form className="grid gap-4" noValidate onSubmit={(event) => {
        event.preventDefault()
        setAttempted(true)
        if (!valid || busy) return
        const signature = JSON.stringify({ credits, revision: number.revision, agentId: number.agentId })
        const key = attempt?.signature === signature ? attempt.key : crypto.randomUUID()
        setAttempt({ signature, key })
        setSaved(false)
        action.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id + '/prepaid',
          body: { revision: number.revision, idempotencyKey: key, reserveCredits: credits,
            authorizeAgent: false } }, { onSuccess: () => {
          setCredits(''); setAttempt(undefined); setAttempted(false); setSaved(true)
        } })
      }}>
        <FormField error={attempted ? credits.trim() ? (valid ? undefined : t('prepaid.amountGreaterThanZero'))
          : commonT('required') : undefined}
          label={t('prepaid.additionalCredits')} help={t('prepaid.reserveHelp')} required>
          <Input inputMode="decimal" value={credits} maxLength={80} disabled={busy}
            onChange={(event) => { setCredits(event.target.value); setSaved(false) }} />
        </FormField>
        {isSmsCreditRefusal(action.error) ? <BillingRecoveryNotice message={t('prepaid.insufficient')} />
          : <SmsError error={billingActionErrorMessage(action.error) ?? undefined} />}
        {saved && <p role="status">{t('prepaid.saved')}</p>}
        <div><button type="submit" className="admin-button admin-button-primary"
          disabled={busy}>{t('prepaid.reserve')}</button></div>
      </form>}
    </>}</SmsQuery>
  </Section>
}
