import { useState } from 'react'
import { smsMoney, smsPriceTimes } from '../../../facades/sms/display'
import { smsSearchDigits, type NumberUse } from '../../../facades/sms/number-choice'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { BusinessAddressProps } from '../../../components/features/sms/BusinessAddress'
import { useNumberPurchase, type PurchaseProps } from '../../../components/features/sms/NumberPurchase'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { useRegionItems } from './BillingRegion'
import { useSmsErrors } from './NumberRouting'
import { PhoneAddress } from './PhoneAddress'
import { PhonePayments } from './PhonePayments'

type Purchase = ReturnType<typeof useNumberPurchase>

export function numberUseItems(t: Purchase['t'], use: NumberUse | undefined, uses: NumberUse[],
  unconfirmed: boolean,
  choose: (id: NumberUse) => void): AdminItem[] {
  if (!use) return []
  if (uses.length === 1) return [{ id: 'use', kind: 'notice', label: t(use === 'voiceOnly' ? 'numbersSupportCalls'
    : use === 'voiceTextsOnly' ? unconfirmed ? 'callsUnconfirmed' : 'numbersSupportTexts' : 'numbersSupportCallsAndTexts') }]
  return [{ id: 'use', kind: 'chips', selected: use, label: t('numberUse'), choices: uses.map(id => ({
    id, label: t(unconfirmed && id === 'voiceTextsOnly' ? 'texts' : id), run: () => choose(id),
  })) }]
}


function useSelection(model: Purchase) {
  const { t, inventory, change, digits, setDigits, showOther, searched, submitting, available, ticked, names } = model
  const [revision, refresh] = useState(0)
  const id = 'digits-' + revision
  const items: AdminItem[] = [{ id: 'available', kind: 'row', label: t('availableNumbers') },
    { id, form: id, kind: 'field', label: t('digitsToInclude'), placeholder: t('digitsPlaceholder'),
      value: digits, limit: 10, disabled: submitting, run: input => {
        const normalized = smsSearchDigits(input[id]!)
        setDigits(normalized)
        if (normalized !== input[id]) refresh(i => i + 1)
      } },
    { id: 'search-numbers', kind: 'button', label: digits ? t('findNumbersWith', { digits }) : t('showDifferentNumbers'),
      disabled: inventory.isFetching || digits.length === 1 || submitting, run: showOther }]
  if (inventory.isFetching) items.push({ id: 'reading', kind: 'loading', label: t('readingNumbers') })
  else if (!available.length) items.push({ id: 'empty', kind: 'empty', label: t(searched ? 'noNumbersWithDigits' : 'noInventory') })
  else for (const { number } of available) {
    const chosen = ticked.includes(number)
    items.push({ id: 'select-' + number, kind: 'switchRow', checked: chosen, label: number,
      run: submitting ? undefined : () => change(current => ({ ...current,
        numbers: chosen ? ticked.filter(n => n !== number) : [...ticked, number] })) })
    const name = 'name-' + number
    if (chosen) items.push({ id: name, form: name, kind: 'field', label: t('numberNameFor', { number }),
      placeholder: t('numberNameOptional'), limit: 80, disabled: submitting, value: names[number] ?? '',
      run: input => change(current => ({ ...current, names: { ...current.names, [number]: input[name]! } })) })
  }
  return items
}

function prices(model: Purchase, onBack?: () => void) {
  const { t, locale, monthly, inventory, use, expired, quoted, canChoose, submitting, ticked, purchase,
    canRefresh } = model
  const label = inventory.data?.quotationIssue === 'NUMBER_TYPE_PRICE_REQUIRED' ? t('numberTypePriceMissing')
    : inventory.data?.quotation === 'unavailable' ? t('quotationUnavailable')
      : !monthly ? t('pricingUnavailable') : expired ? t('quoteExpired')
        : t('monthlyFinalPrice', { price: smsMoney(monthly.amount, monthly.currency, locale) })
  const items: AdminItem[] = [{ id: 'price', kind: 'notice', label: model.regionNeeded ? t('regionNeeded') : label }]
  if (quoted && monthly && !expired && use !== 'voiceOnly') {
    items.push({ id: 'per-message', kind: 'notice', label: t('smsPerMessage') })
  }
  if (onBack) items.push({ id: 'back', kind: 'button', label: t('back'), run: onBack, disabled: submitting })
  if (quoted && monthly && !expired) items.push({ id: 'purchase', kind: 'button', primary: true,
    label: t('addNumbersPrice', { count: ticked.length,
      price: smsMoney(smsPriceTimes(monthly.amount, ticked.length), monthly.currency, locale) }),
    disabled: !canChoose || submitting, run: () => void purchase() })
  else if (canRefresh) items.push({ id: 'refresh', kind: 'button', label: t('refreshPrices'),
    disabled: inventory.isFetching, run: () => void inventory.refetch() })
  return items
}

export function PhonePurchase({ context, offers, ...frame }: AccountFrame & {
  context: PurchaseProps; offers?: AdminItem[]
}) {
  const model = useNumberPurchase(context)
  const { application, business, onBack } = context
  const { t, inventory, change, restriction, addressId, failure, paying, paymentOperations, begun, onNumber,
    onAll, onCancelled, use, uses, stock, setPreferredUse } = model
  const { state } = useAdminList()
  const errors = useSmsErrors()
  const selection = useSelection(model)
  const items = [...frame.items, ...errors('failure', failure ? { ...failure.detail, message: t('numberNotAdded', {
    number: failure.number, reason: failure.detail?.message ?? '' }) } : undefined)]
  if (application.status !== 'approved') return <AdminContent {...frame} items={[...items,
    { id: 'approval', kind: 'notice', label: t('approvalBeforePurchase') }]} />
  if (paying) return <PhonePayments {...frame} items={items}
    context={{ operationIds: paymentOperations, begun, onNumber, onAll, onCancelled }} />
  const pending = state(inventory, t('loadFailed'))
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (offers) items.push(...offers)
  else items.push({ id: 'type', kind: 'row', label: t('rentalType.' + application.numberType) },
    ...numberUseItems(t, use, uses, stock.some(row => row.voice === null), setPreferredUse))
  items.push(...selection)
  const tail = prices(model, onBack)
  const address = restriction && { application, business, value: addressId, autoSelect: 'first' as const, restriction,
    onChange: (value: string) => change(current => ({ ...current, addressId: value })) }
  if (model.regionNeeded) return <PurchaseRegion {...frame} items={[...items, tail[0]!]} onSet={model.onRegion}
    tail={tail.slice(1)} address={address || undefined} />
  if (address) return <PhoneAddress {...frame} items={items} tail={tail} context={address} />
  return <AdminContent {...frame} items={[...items, ...tail]} />
}

function PurchaseRegion({ onSet, address, tail, ...frame }: AccountFrame & {
  onSet: () => void; address?: BusinessAddressProps; tail: AdminItem[]
}) {
  const controls = [...useRegionItems(onSet), ...tail]
  if (address) return <PhoneAddress {...frame} context={address} tail={controls} />
  return <AdminContent {...frame} items={[...frame.items, ...controls]} />
}
