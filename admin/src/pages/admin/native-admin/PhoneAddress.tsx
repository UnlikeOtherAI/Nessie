import { useId } from 'react'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import { countryOptions } from '../../../lib/countries'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { fieldLimits, useBusinessAddress, type BusinessAddressProps } from '../../../components/features/sms/BusinessAddress'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { useSmsErrors } from './NumberRouting'
import { useOperationItems } from './PhoneNumber'
import { usePhoneCopy } from './PhoneNumbers'

export function PhoneAddress({ context, tail, others = [], ...frame }: AccountFrame & {
  context: BusinessAddressProps; others?: BusinessAddressProps[]; tail: AdminItem[]
}) {
  const { value, label, onChange, restriction = 'any', business } = context
  const { t, i18n, commonT, action, fields, setFields, creating, usable, attempted, begin, save, cancel } =
    useBusinessAddress(context)
  const errors = useSmsErrors()
  const form = useId()
  const { country } = usePhoneCopy()
  const items: AdminItem[] = [...frame.items, { id: form + '-addresses', kind: 'select', selected: value,
    label: label ?? t('numberAddress'), choices: [
      { id: '', label: t('selectAddress'), run: () => onChange('') },
      ...usable.map(row => ({ id: row.id, label: row.street + ', ' + row.city + ' · ' + country(row.country),
        run: () => onChange(row.id) })),
    ] }, { id: form + '-restriction', kind: 'notice', label: t(`addressRequirement.${restriction}`) }]
  if (!creating) items.push({ id: form + '-new-address', kind: 'button', label: t('addBusinessAddress'), run: begin })
  else {
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      const id = form + '-' + key
      const label = t(`addressFields.${key}`)
      if (key === 'country') items.push({ id, kind: 'select', selected: fields.country, label,
        choices: countryOptions(i18n.resolvedLanguage).map(row => ({ id: row.code, label: row.name,
          run: () => setFields({ ...fields, country: row.code }) })) })
      else items.push({ id, form: id, kind: 'field', label, required: true, limit: fieldLimits[key], value: fields[key],
        error: attempted && !fields[key].trim() ? commonT('required') : undefined,
        run: input => setFields({ ...fields, [key]: input[id]! }) })
    }
    items.push({ id: form + '-save-address', kind: 'button', label: t('saveAddress'), disabled: action.isPending, run: save },
      { id: form + '-cancel-address', kind: 'button', label: t('cancelAddress'), disabled: action.isPending, run: cancel })
  }
  items.push(...errors(form + '-address-error', smsErrorMessage(action.error)))
  if (others.length) return <PhoneAddress {...frame} context={others[0]!} others={others.slice(1)}
    items={items} tail={tail} />
  items.push(...tail)
  const operations = business.addresses.filter(row =>
    row.operationId && ['dispatching', 'uncertain'].includes(row.state))
  if (operations.length) return <AddressOperations {...frame} items={items} rows={operations} />
  return <AdminContent {...frame} items={items} />
}

function AddressOperations({ rows, ...frame }: AccountFrame & {
  rows: BusinessAddressProps['business']['addresses']
}) {
  const [row, ...rest] = rows
  const extra = useOperationItems({ id: row!.operationId!, state: row!.state, kind: 'address' })
  const items = [...frame.items, ...extra]
  return rest.length ? <AddressOperations {...frame} rows={rest} items={items} />
    : <AdminContent {...frame} items={items} />
}
