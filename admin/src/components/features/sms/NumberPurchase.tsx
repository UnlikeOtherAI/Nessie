import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { smsKeys } from '../../../facades/sms/keys'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { z } from 'zod'
import { Section } from '../../shared/PageBody'
import { useSmsAction, useSmsDirectory, useSmsInventory } from '../../../facades/sms/hooks'
import type { SmsApplication, SmsBusiness } from '../../../facades/sms/contracts'
import { smsErrorMessage, type SmsErrorDetail } from '../../../facades/sms/error-message'
import { smsMoney, smsPriceTimes } from '../../../facades/sms/display'
import { numberUses, smsTickedNumbers, type NumberUse } from '../../../facades/sms/number-choice'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import { SmsError, SmsQuery } from './SmsPage'
import { WizardActions } from './WizardActions'
import { NumberPrices } from './NumberPrices'
import { BusinessAddress } from './BusinessAddress'
import { NumberChoice } from './NumberChoice'
import { NumberUseChoice } from './NumberUseChoice'
import { NumberPayments } from './NumberPayments'
import { BillingRegionChoice } from '../billing/BillingRegionChoice'

// `numbers` is null until the person ticks; the first offered number is ticked for them until then.
const PurchaseDraft = z.object({ numbers: z.array(z.string()).nullable(), names: z.record(z.string()).default({}),
  addressId: z.string(),
  settledOperationIds: z.array(z.string()).default([]),
  // One idempotency key per number, kept while its request is unchanged, so a retry replays rather than buys twice.
  attempts: z.record(z.object({ signature: z.string(), key: z.string().uuid() })).default({}) })
type Draft = z.infer<typeof PurchaseDraft>
type Failure = { number: string; detail: SmsErrorDetail | undefined }

/**
 * Choose numbers, each with an optional name, and press the priced button; then pay for each. Choosing is the
 * wizard's `chooseNumber` step; payment is the `operation` parameter, one operation per number.
 */
export type PurchaseProps = {
  application: SmsApplication
  business: SmsBusiness
  onBack?: () => void
  active?: boolean
  requestedUse?: NumberUse
  offerSelector?: ReactNode
}

export const useNumberPurchase = ({ application, business, requestedUse }: PurchaseProps) => {
  const { t, i18n } = useTranslation('sms')
  const locale = i18n.resolvedLanguage
  const navigate = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const operationParam = params.get('operation')?.split(',').filter(Boolean) ?? []
  const directory = useSmsDirectory()
  // The digits typed, and those the list was read with: typing searches nothing until the search is pressed.
  const [digits, setDigits] = useState('')
  const [searched, setSearched] = useState('')
  const recovery = useDraft<Draft>(draftKey('sms-purchase', application.id), {
    initial: { numbers: null, names: {}, addressId: '',
      settledOperationIds: [], attempts: {} },
    revive: (value) => { const parsed = PurchaseDraft.safeParse(value); return parsed.success ? parsed.data : null },
  })
  const inventory = useSmsInventory(application.id, application.status === 'approved' && !operationParam.length,
    searched, false)
  const currentDraft = useRef(recovery.draft)
  currentDraft.current = recovery.draft
  const { numbers, names, addressId, attempts } = recovery.draft
  const acquiring = (directory.data?.numbers ?? []).filter((row) => row.applicationId === application.id
    && row.operation?.kind === 'acquire')
  const heldOperations = acquiring.filter((row) => ['setup', 'unacquired'].includes(row.status)
    && (!numbers?.length || numbers.includes(row.number))
    && !['cancelled', 'succeeded'].includes(row.operation!.state)
    // The server only records this pair after billing confirms it has ended.
    && !(row.status === 'unacquired' && row.operation!.state === 'failed')).map((row) => row.operation!.id)
  const paymentOperations = operationParam.length ? operationParam : heldOperations
  const failedOperations = acquiring.filter((row) => row.number in attempts && row.status === 'unacquired'
    && row.operation!.state === 'failed' && !recovery.draft.settledOperationIds.includes(row.operation!.id))
  const failedKey = failedOperations.map((row) => row.operation!.id).join(',')
  const { setDraft: setRecovery, flush: flushRecovery } = recovery
  // Retire an ended attempt once, without discarding a newer unresolved retry.
  useEffect(() => {
    if (!failedKey || heldOperations.length) return
    const ended = failedKey.split(',')
    setRecovery((value) => ({ ...value, settledOperationIds: [...value.settledOperationIds, ...ended],
      attempts: Object.fromEntries(Object.entries(value.attempts).filter(([number]) =>
        !failedOperations.some((row) => row.number === number))) }))
    void flushRecovery()
    // Keyed on the ended operations: the rows they come from are read again on every directory poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedKey, heldOperations.length, setRecovery, flushRecovery])
  const change = (update: (current: Draft) => Draft) => { recovery.setDraft(update); void recovery.flush() }
  const [clock, setClock] = useState(Date.now)
  const [submitting, setSubmitting] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const action = useSmsAction()
  const cache = useQueryClient()
  const content = useTeamContentContext()
  // The payments this session began, and what their purchase answered, so the payment step starts from it.
  const [begun, setBegun] = useState<ReadonlySet<string>>(() => new Set())
  const price = inventory.data?.monthlyQuote
  const monthly = price?.direction === 'monthly' && price.country === application.country
    && price.numberType === application.numberType ? price : null
  const [preferredUse, setPreferredUse] = useState<NumberUse>()
  const stock = (inventory.data?.numbers ?? []).filter((row) => row.country === application.country
    && row.numberType === application.numberType)
  const offered = numberUses(stock, requestedUse ?? preferredUse)
  const { uses, use } = offered
  const available = requestedUse && use !== requestedUse ? [] : offered.numbers
  const ticked = smsTickedNumbers(numbers, available)
  const tickedRows = available.filter((row) => ticked.includes(row.number))
  const needing = tickedRows.filter((row) => row.addressRequirements !== 'none')
  const restriction = needing[0]?.addressRequirements
  // One business address serves every ticked number that needs one.
  const addressReady = !needing.length || business.addresses.some((row) => row.id === addressId
    && row.state === 'ready' && needing.every((number) => number.addressRequirements === 'any'
      || (number.addressRequirements === 'local' ? row.country === application.country
        : row.country !== application.country)))
  const expired = Boolean(monthly && Date.parse(monthly.expiresAt) <= clock)
  const quoted = monthly && inventory.data?.quotation === 'available'
  const canRefresh = inventory.data?.quotation === 'available'
    || inventory.data?.quotationIssue === 'NUMBER_TYPE_PRICE_REQUIRED'
  const canChoose = ticked.length > 0 && addressReady && !inventory.isFetching
  useEffect(() => {
    const interval = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [])
  const showOther = () => {
    setFailure(null); action.reset()
    if (digits !== searched) setSearched(digits)
    else void inventory.refetch()
  }
  const purchase = async () => {
    // Pressing the button that carries the price is the acceptance of that price for every ticked number.
    if (!quoted || !canChoose || Date.parse(monthly.expiresAt) <= Date.now()) return
    setFailure(null); setSubmitting(true)
    const operations: string[] = [], added: string[] = [], addedNumbers: string[] = []
    const sent: Record<string, string> = {}
    let failed: Failure | null = null
    for (const row of tickedRows) {
      const body = { number: row.number, name: names[row.number]?.trim() || row.number, description: '',
        quoteId: monthly.id, addressId: row.addressRequirements !== 'none' ? addressId : null,
        allowCalls: false, requireSms: row.sms, requireVoice: use !== 'voiceTextsOnly' }
      const signature = JSON.stringify(body)
      sent[row.number] = body.name
      const prior = currentDraft.current.attempts[row.number]
      const key = prior?.signature === signature ? prior.key : crypto.randomUUID()
      recovery.setDraft((current) => ({ ...current,
        attempts: { ...current.attempts, [row.number]: { signature, key } } }))
      await recovery.flush()
      try {
        const result = await action.mutateAsync({ path: 'applications/' + application.id + '/purchase',
          body: { ...body, idempotencyKey: key } })
        if (result.operationId && result.paymentState) {
          operations.push(result.operationId)
          cache.setQueryData(smsKeys.payment(content.generation, result.operationId), result)
        }
        else if (result.id) { added.push(result.id); addedNumbers.push(row.number) }
      } catch (error) {
        failed = { number: row.number, detail: smsErrorMessage(error) }
        // A taken number means the offered list is stale; read it again.
        if (error instanceof ApiClientError && error.code === 'NUMBER_UNAVAILABLE') void inventory.refetch()
        break
      }
    }
    setSubmitting(false); setFailure(failed)
    if (operations.length) setBegun((current) => new Set([...current, ...operations]))
    if (operations.length) setParams((current) => {
      const updated = new URLSearchParams(current)
      updated.set('operation', operations.join(','))
      return updated
    }, { replace: true, state: location.state })
    else if (added.length && !failed) {
      // An added number retires its key; a name edited while it was being added stays for the person.
      const current = currentDraft.current
      if (addedNumbers.some((number) => (current.names[number]?.trim() || number) !== sent[number])) {
        change((value) => ({ ...value, attempts: Object.fromEntries(Object.entries(value.attempts)
          .filter(([number]) => !addedNumbers.includes(number))) }))
      } else recovery.clear()
      void navigate(added.length === 1 ? '/admin/phone-numbers/' + added[0] : '/admin/phone-numbers')
    }
  }
  // Prices wait for the organisation's billing region: the same choice as Credits and billing, here, and on to
  // the prices once it is set.
  const regionNeeded = inventory.data?.quotationIssue === 'BILLING_REGION_REQUIRED'
    || failure?.detail?.code === 'BILLING_REGION_REQUIRED'
  const paying = paymentOperations.length > 0 && !(failure && !operationParam.length)
  const onNumber = (id: string) => { void navigate('/admin/phone-numbers/' + id) }
  const onAll = () => { recovery.clear(); void navigate('/admin/phone-numbers') }
  const onCancelled = () => {
    recovery.clear(); setFailure(null); action.reset()
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('operation'); next.set('step', 'chooseNumber')
      return next
    }, { replace: true, state: location.state })
    void inventory.refetch()
  }
  const onRegion = () => { setFailure(null); action.reset(); void inventory.refetch() }
  return {
    t, locale, inventory, change, failure, paying, paymentOperations, begun, onNumber, onAll, onCancelled, onRegion,
    monthly, use, uses, stock, setPreferredUse, available, ticked, showOther, digits, searched, setDigits, names,
    restriction, addressId, submitting, canChoose, quoted, expired, canRefresh, regionNeeded, purchase,
  }
}

export const NumberPurchase = (props: PurchaseProps) => {
  const { application, business, onBack, active = true, offerSelector } = props
  const {
    t, locale, inventory, change, failure, paying, paymentOperations, begun, onNumber, onAll, onCancelled, onRegion,
    monthly, use, uses, stock, setPreferredUse, available, ticked, showOther, digits, searched, setDigits, names,
    restriction, addressId, submitting, canChoose, quoted, expired, canRefresh, regionNeeded, purchase,
  } = useNumberPurchase(props)
  const prices = regionNeeded ? <div className="grid gap-2" data-sms-region-doorway>
    <p className="font-medium">{t('regionNeeded')}</p>
    <BillingRegionChoice onSet={onRegion} />
  </div> : inventory.data?.quotationIssue === 'NUMBER_TYPE_PRICE_REQUIRED'
    ? <p role="status">{t('numberTypePriceMissing')}</p>
    : <NumberPrices monthly={monthly} sms={use !== 'voiceOnly'} expired={expired} quotation={inventory.data?.quotation} />
  const failureNotice = failure && <SmsError error={{ ...failure.detail, message: t('numberNotAdded', {
    number: failure.number, reason: failure.detail?.message ?? '' }) }} />
  if (application.status !== 'approved') return <p>{t('approvalBeforePurchase')}</p>
  // A purchase refused before any payment began is told on the step it was pressed on, even when its claim left
  // an operation for the payment step to continue later.
  if (paying) return <NumberPayments operationIds={paymentOperations} active={active} begun={begun}
    notice={failureNotice} onNumber={onNumber} onAll={onAll} onCancelled={onCancelled} />
  return <Section title={t('chooseNumber')}>
    <SmsQuery query={inventory}>{() => <div className="grid min-w-0 gap-5">
      {failureNotice}
      {offerSelector ?? <>
        <p>{t(`rentalType.${application.numberType}`)}</p>
        <NumberUseChoice use={use} uses={uses} unconfirmed={stock.some((row) => row.voice === null)}
          onChoose={setPreferredUse} />
      </>}
      <NumberChoice available={available} ticked={ticked} reading={inventory.isFetching} onShowOther={showOther}
        digits={digits} searched={searched} onDigits={setDigits} names={names}
        onTick={(next) => change((current) => ({ ...current, numbers: next }))}
        onName={(number, name) => change((current) => ({ ...current, names: { ...current.names, [number]: name } }))} />
      {restriction && <BusinessAddress application={application} business={business} value={addressId}
        autoSelect="first" restriction={restriction}
        onChange={(value) => change((current) => ({ ...current, addressId: value }))} />}
      {prices}
      <WizardActions onBack={onBack} busy={submitting} active={active}>
        {quoted && monthly && !expired ? <button type="button" className="admin-button admin-button-primary"
          disabled={!canChoose || submitting} onClick={() => { void purchase() }}>{t('addNumbersPrice', {
            count: ticked.length,
            price: smsMoney(smsPriceTimes(monthly.amount, ticked.length), monthly.currency, locale),
          })}</button> : canRefresh && <button type="button"
          className="admin-button admin-button-primary" disabled={inventory.isFetching}
          onClick={() => { void inventory.refetch() }}>{t('refreshPrices')}</button>}
      </WizardActions>
    </div>}</SmsQuery>
  </Section>
}
