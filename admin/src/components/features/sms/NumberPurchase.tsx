import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useEffect, useId, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction, useSmsInventory } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'
import { NumberPrices } from './NumberPrices'
import { BusinessAddress } from './BusinessAddress'
import { smsPriceAmount } from '../../../facades/sms/display'
import { NumberPayment } from './NumberPayment'

export const NumberPurchase = ({ application, business, onBack, active = true }: {
  application: SmsApplication; business: SmsBusiness; onBack?: () => void; active?: boolean
}) => {
  const { t, i18n } = useTranslation('sms')
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const operationId = params.get('operation')
  const inventory = useSmsInventory(application.id, application.status === 'approved' && !operationId)
  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [addressId, setAddressId] = useState('')
  const [consent, setConsent] = useState('')
  const [confirmedPrices, setConfirmedPrices] = useState('')
  const [clock, setClock] = useState(Date.now)
  const [attempt, setAttempt] = useState<{ signature: string; key: string }>()
  const action = useSmsAction()
  const formId = useId()
  const monthly = inventory.data?.monthlyQuote ?? null
  const messages = inventory.data?.messageQuotes ?? []
  const selected = inventory.data?.numbers.find((row) => row.number === number)
  const expired = Boolean(monthly && [monthly, ...messages].some((quote) => Date.parse(quote.expiresAt) <= clock))
  const signature = JSON.stringify({ monthly, messages, number, addressId })
  const priceSignature = JSON.stringify({ monthly, messages })
  const priceChanged = Boolean(confirmedPrices && confirmedPrices !== priceSignature)
  const accepted = consent === signature
  const addressRequired = selected && selected.addressRequirements !== 'none'
  const addressReady = !addressRequired || business.addresses.some((row) => row.id === addressId && row.state === 'ready'
    && (selected.addressRequirements === 'any' || (selected.addressRequirements === 'local'
      ? row.country === application.country : row.country !== application.country)))
  const canPurchase = monthly && inventory.data?.quotation === 'available' && !expired && selected && addressReady
  useEffect(() => {
    const interval = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [])
  if (application.status !== 'approved') return <p>{t('approvalBeforePurchase')}</p>
  if (operationId) return <NumberPayment operationId={operationId} active={active}
    onDone={(id) => { void navigate('/admin/phone-numbers/' + id) }} onCancelled={() => {
      setNumber(''); setConsent(''); setAttempt(undefined)
      setParams((current) => { const next = new URLSearchParams(current); next.delete('operation'); return next })
    }} />
  return <Section title={t('chooseNumber')} description={t(smsReviewEnabled ? 'inventoryExplanation' : 'liveInventoryExplanation')}>
    <SmsQuery query={inventory}>{() => <form id={formId} className="grid gap-5" onSubmit={(event) => {
      event.preventDefault()
      if (!canPurchase || !accepted || Date.parse(monthly.expiresAt) <= Date.now()) return
      const key = attempt?.signature === signature ? attempt.key : crypto.randomUUID()
      setAttempt({ signature, key })
      action.mutate({ path: 'applications/' + application.id + '/purchase', body: {
        number, name, description, quoteId: monthly.id,
        addressId: addressRequired ? addressId : null, idempotencyKey: key,
      } }, { onSuccess: (result) => {
        if (result.operationId && result.paymentState) setParams((current) => {
          const updated = new URLSearchParams(current)
          updated.set('operation', result.operationId!)
          return updated
        }, { replace: true })
        else if (result.id) void navigate('/admin/phone-numbers/' + result.id)
      } })
    }}>
      <FormField label={t('availableNumber')} required><Select required value={number}
        onChange={(event) => { setNumber(event.target.value); setConsent('') }}>
        <option value="">{t('selectNumber')}</option>
        {inventory.data?.numbers.map((row) =>
          <option value={row.number} key={row.number}>{row.number} · {t('mobileSms')}</option>)}
      </Select></FormField>
      {inventory.data?.numbers.length === 0 && <p>{t('noInventory')}</p>}
      <NumberPrices monthly={monthly} messages={messages} expired={expired}
        busy={inventory.isFetching || action.isPending}
        onRefresh={() => { setConsent(''); void inventory.refetch() }} />
      <FormField label={t('numberName')} required><Input value={name} required
        placeholder={t('nameExample')} onChange={(event) => setName(event.target.value)} /></FormField>
      <FormField label={t('description')}><Textarea value={description}
        onChange={(event) => setDescription(event.target.value)} /></FormField>
      {addressRequired && <BusinessAddress application={application} business={business} value={addressId}
        onChange={setAddressId} restriction={selected.addressRequirements} />}
      <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
      {monthly && !expired && inventory.data?.quotation === 'available'
          && <div className="border-t border-[color:var(--sep)] pt-3">
            {priceChanged && <p role="status" className="pb-3 text-sm">{t('quoteChanged')}</p>}
            <label className="flex min-h-11 items-center gap-3 pb-3 text-sm">
            <input type="checkbox" checked={accepted} disabled={!canPurchase || action.isPending}
              onChange={(event) => {
                setConsent(event.target.checked ? signature : '')
                if (event.target.checked) setConfirmedPrices(priceSignature)
              }} />
            {t(smsReviewEnabled ? 'samplePriceConsent' : 'priceConsent', {
              currency: monthly.currency, price: smsPriceAmount(monthly.amount, i18n.resolvedLanguage),
            })}</label></div>}
      <WizardActions onBack={onBack} busy={action.isPending} active={active}>
        <button className="admin-button admin-button-primary" disabled={!canPurchase || !accepted || action.isPending}
          type="submit" form={formId}>{t(smsReviewEnabled ? 'addSampleNumber' : 'payment.next')}</button>
      </WizardActions>
    </form>}</SmsQuery>
  </Section>
}
