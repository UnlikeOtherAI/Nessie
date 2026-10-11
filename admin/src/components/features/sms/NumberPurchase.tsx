import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { Section } from '../../shared/PageBody'
import { useSmsAction, useSmsDirectory, useSmsInventory } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'
import { NumberPrices } from './NumberPrices'
import { BusinessAddress } from './BusinessAddress'
import { smsCountryName, smsPriceAmount } from '../../../facades/sms/display'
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
  const locale = i18n.resolvedLanguage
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
  const { number, name, addressId, attempt } = recovery.draft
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
  const [clock, setClock] = useState(Date.now)
  const action = useSmsAction()
  const formId = useId()
  const monthly = inventory.data?.monthlyQuote ?? null
  const available = inventory.data?.numbers ?? []
  // The first available number is chosen for the person; the list is there to change it.
  const chosen = available.some((row) => row.number === number) ? number : available[0]?.number ?? ''
  const selected = available.find((row) => row.number === chosen)
  const defaultName = t('defaultNumberName', { country: smsCountryName(application.country, locale) })
  const numberName = name.trim() || defaultName
  // The name starts as "<Country> SMS" once per opened form; the person may rename it.
  const named = useRef(false)
  useEffect(() => {
    if (named.current) return
    named.current = true
    if (!currentDraft.current.name) change('name', defaultName)
    // Runs once per opened form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const expired = Boolean(monthly && Date.parse(monthly.expiresAt) <= clock)
  const addressRequired = selected && selected.addressRequirements !== 'none'
  const addressReady = !addressRequired || business.addresses.some((row) => row.id === addressId && row.state === 'ready'
    && (selected.addressRequirements === 'any' || (selected.addressRequirements === 'local'
      ? row.country === application.country : row.country !== application.country)))
  const quoted = monthly && inventory.data?.quotation === 'available'
  const canPurchase = quoted && !expired && selected && addressReady
  useEffect(() => {
    const interval = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [])
  if (application.status !== 'approved') return <p>{t('approvalBeforePurchase')}</p>
  if (paymentOperationId) return <NumberPayment operationId={paymentOperationId} active={active}
    onDone={(id) => { void navigate('/admin/phone-numbers/' + id) }} onCancelled={() => {
      recovery.clear()
      setParams((current) => { const next = new URLSearchParams(current); next.delete('operation'); return next })
    }} />
  return <Section title={t('chooseNumber')}>
    <SmsQuery query={inventory}>{() => <form id={formId} className="grid min-w-0 gap-5" onSubmit={(event) => {
      event.preventDefault()
      // Pressing the button that carries the price is the acceptance of that price.
      if (!canPurchase || Date.parse(monthly.expiresAt) <= Date.now()) return
      const body = {
        number: chosen, name: numberName, description: '', quoteId: monthly.id,
        addressId: addressRequired ? addressId : null,
      }
      const sentFields = JSON.stringify({ number: chosen, name, addressId })
      const requestSignature = JSON.stringify(body)
      const key = attempt?.signature === requestSignature ? attempt.key : crypto.randomUUID()
      recovery.setDraft((current) => ({ ...current, number: chosen, attempt: { signature: requestSignature, key } }))
      void recovery.flush()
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
          if (JSON.stringify({ number: current.number, name: current.name,
            addressId: current.addressId }) === sentFields) recovery.clear()
          else { recovery.setDraft({ ...current, attempt: null }); void recovery.flush() }
          void navigate('/admin/phone-numbers/' + result.id)
        }
      } })
    }}>
      {available.length === 0 ? <p>{t('noInventory')}</p>
        : <ChoiceGroup variant="card" label={t('availableNumber')} value={chosen}
          options={available.map((row) => ({ value: row.number, label: row.number }))}
          onChange={(value) => change('number', value)} />}
      <FormField label={t('numberName')} help={t('numberNameHelp')}><Input value={name} maxLength={80}
        onChange={(event) => change('name', event.target.value)} /></FormField>
      {addressRequired && <BusinessAddress application={application} business={business} value={addressId}
        autoSelect="first" onChange={(value) => change('addressId', value)} restriction={selected.addressRequirements} />}
      <NumberPrices monthly={monthly} expired={expired} quotation={inventory.data?.quotation} />
      <SmsError error={action.error ? formErrorMessage(action.error, action.error.message) : undefined} />
      <WizardActions onBack={onBack} busy={action.isPending || inventory.isFetching} active={active}>
        {quoted && !expired ? <button className="admin-button admin-button-primary"
          disabled={!canPurchase || action.isPending} type="submit" form={formId}>{t('addNumberPrice', {
            currency: monthly.currency, price: smsPriceAmount(monthly.amount, locale),
          })}</button> : inventory.data?.quotation === 'available' && <button className="admin-button admin-button-primary"
          type="button" disabled={inventory.isFetching} onClick={() => { void inventory.refetch() }}>
          {t('refreshPrices')}</button>}
      </WizardActions>
    </form>}</SmsQuery>
  </Section>
}
