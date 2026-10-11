import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction, useSmsDirectory, useSmsInventory } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsReviewEnabled } from '../../../lib/sms-review'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'
import { NumberPrices } from './NumberPrices'
import { BusinessAddress } from './BusinessAddress'
import { smsPriceAmount } from '../../../facades/sms/display'
import { NumberPayment } from './NumberPayment'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { z } from 'zod'

const PurchaseDraft = z.object({ number: z.string(), name: z.string(), description: z.string(), addressId: z.string(),
  settledOperationIds: z.array(z.string()).default([]),
  attempt: z.object({ signature: z.string(), key: z.string().uuid() }).nullable() })

export const NumberPurchase = ({ application, business, onBack, active = true }: {
  application: SmsApplication; business: SmsBusiness; onBack?: () => void; active?: boolean
}) => {
  const { t, i18n } = useTranslation('sms')
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const operationId = params.get('operation')
  const directory = useSmsDirectory()
  const inventory = useSmsInventory(application.id, application.status === 'approved' && !operationId)
  const recovery = useDraft<z.infer<typeof PurchaseDraft>>(draftKey('sms-purchase', application.id), {
    initial: { number: '', name: '', description: '', addressId: '', attempt: null, settledOperationIds: [] },
    revive: (value) => { const parsed = PurchaseDraft.safeParse(value); return parsed.success ? parsed.data : null },
  })
  const currentDraft = useRef(recovery.draft)
  currentDraft.current = recovery.draft
  const { number, name, description, addressId, attempt } = recovery.draft
  const heldOperation = directory.data?.numbers.find((row) => row.applicationId === application.id
    && ['setup', 'unacquired'].includes(row.status) && (!number || row.number === number)
    && row.operation?.kind === 'acquire'
    && !['cancelled', 'succeeded'].includes(row.operation.state)
    // The server only records this pair after billing confirms it has ended.
    && !(row.status === 'unacquired' && row.operation.state === 'failed'))?.operation?.id
  const paymentOperationId = operationId ?? heldOperation
  const failedOperation = directory.data?.numbers.find((row) => row.applicationId === application.id
    && row.number === number && row.status === 'unacquired' && row.operation?.kind === 'acquire'
    && row.operation.state === 'failed'
    && !recovery.draft.settledOperationIds.includes(row.operation.id))?.operation?.id
  const { setDraft: setRecovery, flush: flushRecovery } = recovery
  // Retire an ended attempt once, without discarding a newer unresolved retry.
  useEffect(() => {
    if (!failedOperation || heldOperation) return
    setRecovery((value) => ({ ...value, attempt: null,
      settledOperationIds: [...value.settledOperationIds, failedOperation] }))
    void flushRecovery()
  }, [failedOperation, heldOperation, setRecovery, flushRecovery])
  const change = <K extends keyof typeof recovery.draft>(key: K, value: typeof recovery.draft[K]) => {
    recovery.setDraft((current) => ({ ...current, [key]: value })); void recovery.flush()
  }
  const [consent, setConsent] = useState('')
  const [confirmedPrices, setConfirmedPrices] = useState('')
  const [clock, setClock] = useState(Date.now)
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
  if (paymentOperationId) return <NumberPayment operationId={paymentOperationId} active={active}
    onDone={(id) => { void navigate('/admin/phone-numbers/' + id) }} onCancelled={() => {
      recovery.clear(); setConsent('')
      setParams((current) => { const next = new URLSearchParams(current); next.delete('operation'); return next })
    }} />
  return <Section title={t('chooseNumber')} description={t(smsReviewEnabled ? 'inventoryExplanation' : 'liveInventoryExplanation')}>
    <SmsQuery query={inventory}>{() => <form id={formId} className="grid gap-5" onSubmit={(event) => {
      event.preventDefault()
      if (!canPurchase || !accepted || Date.parse(monthly.expiresAt) <= Date.now()) return
      const body = {
        number, name, description, quoteId: monthly.id,
        addressId: addressRequired ? addressId : null,
      }
      const sentFields = JSON.stringify({ number, name, description, addressId })
      const requestSignature = JSON.stringify(body)
      const key = attempt?.signature === requestSignature ? attempt.key : crypto.randomUUID()
      change('attempt', { signature: requestSignature, key })
      action.mutate({ path: 'applications/' + application.id + '/purchase', body: {
        ...body, idempotencyKey: key,
      } }, { onSuccess: (result) => {
        if (result.operationId && result.paymentState) setParams((current) => {
          const updated = new URLSearchParams(current)
          updated.set('operation', result.operationId!)
          return updated
        }, { replace: true })
        else if (result.id) {
          const current = currentDraft.current
          if (JSON.stringify({ number: current.number, name: current.name, description: current.description,
            addressId: current.addressId }) === sentFields) recovery.clear()
          else { recovery.setDraft({ ...current, attempt: null }); void recovery.flush() }
          void navigate('/admin/phone-numbers/' + result.id)
        }
      } })
    }}>
      <FormField label={t('availableNumber')} required><Select required value={number}
        onChange={(event) => { change('number', event.target.value); setConsent('') }}>
        <option value="">{t('selectNumber')}</option>
        {inventory.data?.numbers.map((row) =>
          <option value={row.number} key={row.number}>{row.number} · {t('mobileSms')}</option>)}
      </Select></FormField>
      {inventory.data?.numbers.length === 0 && <p>{t('noInventory')}</p>}
      <NumberPrices monthly={monthly} messages={messages} expired={expired}
        busy={inventory.isFetching || action.isPending}
        onRefresh={() => { setConsent(''); void inventory.refetch() }} />
      <FormField label={t('numberName')} required><Input value={name} required
        placeholder={t('nameExample')} onChange={(event) => change('name', event.target.value)} /></FormField>
      <FormField label={t('description')}><Textarea value={description}
        onChange={(event) => change('description', event.target.value)} /></FormField>
      {addressRequired && <BusinessAddress application={application} business={business} value={addressId}
        onChange={(value) => change('addressId', value)} restriction={selected.addressRequirements} />}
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
