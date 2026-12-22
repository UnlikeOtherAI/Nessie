import { useEntitySettings } from '../../../components/features/finance/entities/FinanceBusinessEntitiesPanel'
import { FORM_ENTITY_KINDS, useEntityForm } from '../../../components/features/finance/entities/FinanceEntityForm'
import { financeEntityErrorKey } from '../../../facades/finance-entities/api'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { financeSettingsPath } from '../../../navigation/finance-settings-paths'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { pick, textField } from './AdminFields'

export function FinanceEntities(frame: AccountFrame) {
  const model = useEntitySettings()
  const { t, open, query, showForm, setShowForm, busy, notice, setNotice, handleUpdate, entitySubtitle } = model
  const items: AdminItem[] = [...frame.items, { id: 'intro', kind: 'notice', label: t('entities.intro') }]
  if (query.isError) return <AdminContent {...frame} items={[...items, { id: 'error', kind: 'notice', tone: 'danger',
    label: t('entities.errors.' + financeEntityErrorKey(query.error)) },
    { id: 'retry', kind: 'button', label: t('cash.retry'), run: query.refetch }]} />
  if (!query.data || !query.canUse()) {
    return <AdminContent {...frame} items={[...items, { id: 'loading', kind: 'loading' }]} />
  }
  const entities = query.data.entities.filter(e => !e.archivedAt)
  items.push({ id: 'new', kind: 'button', label: t('entities.actions.add'), primary: true, disabled: busy,
    run: () => { setNotice(undefined); setShowForm(true) } })
  if (notice && !showForm) items.push({ id: 'notice', kind: 'notice', label: t('entities.' +
    (notice.kind === 'error' ? 'errors.' : 'status.') + notice.key), tone: notice.kind === 'error' ? 'danger' : 'success' })
  if (!entities.length) items.push({ id: 'empty', kind: 'empty', label: t('entities.empty') })
  for (const entity of entities) {
    const isDefault = entity.isDefault || query.data.defaultEntityId === entity.id
    const search = 'entityId=' + encodeURIComponent(entity.id)
    const go = (path: string) => { if (query.canUse()) void open(path) }
    items.push({ id: entity.id, kind: 'row', label: entity.name, detail: entity.countryCode + ' · ' + entitySubtitle(entity),
      meta: isDefault ? t('entities.defaultBadge') : undefined, choices: busy ? undefined : [
        { id: 'issuer', label: t('entities.actions.invoiceSettings'), run: () => go(financeSettingsPath('issuer', search)) },
        { id: 'calendar', label: t('compliance.actions.entityCalendar'),
          run: () => go('/finance/live/compliance?' + search) },
        ...isDefault ? [] : [{ id: 'default', label: t('entities.actions.setDefault'),
          run: () => void handleUpdate(entity, { isDefault: true }, 'defaultUpdated') }],
        { id: 'archive', label: t('entities.actions.archive'), danger: true,
          run: () => void handleUpdate(entity, { archived: true }, 'archived') },
      ] })
  }
  if (showForm) return <Create frame={{ ...frame, items }} model={model} first={!entities.length} />
  return <AdminContent {...frame} items={items} />
}

function Create({ frame, model, first }: {
  frame: AccountFrame; model: ReturnType<typeof useEntitySettings>; first: boolean
}) {
  const { handleCreate, busy, setShowForm, notice, setNotice } = model
  const { t, common, name, setName, countryCode, entityKind, setEntityKind, currency, setCurrency,
    setCurrencyEdited, legalForm, setLegalForm, vatRegistered, setVatRegistered, vatNumber, setVatNumber,
    companyRegistrationNumber, setCompanyRegistrationNumber, taxId, setTaxId, isDefault, setIsDefault, fieldErrors,
    setFieldErrors, countryOptions, handleCountryChange, handleSubmit } = useEntityForm(first, handleCreate)
  const close = () => { if (!busy) { setShowForm(false); setNotice(undefined) } }
  const field = (key: string) => t('entities.fields.' + key)
  const options = { limit: 80, disabled: busy }
  const items: AdminItem[] = [
    textField('name', field('name'), name, next => { setName(next); setFieldErrors(old => ({ ...old, name: undefined })) },
      { limit: 160, required: true, error: fieldErrors.name, disabled: busy }),
    pick('country', field('country'), countryCode, countryOptions.map(({ code, label }) => ({ value: code, label })),
      code => { if (!busy) handleCountryChange(code) }),
    pick('kind', field('kind'), entityKind, FORM_ENTITY_KINDS.map(value => ({
      value, label: t('entities.kinds.' + value),
    })), value => { if (!busy) setEntityKind(value) }),
    textField('currency-' + countryCode, field('currency'), currency, next => {
      setCurrencyEdited(true); setCurrency(next); setFieldErrors(old => ({ ...old, currency: undefined }))
    }, { limit: 3, required: true, error: fieldErrors.currency, disabled: busy }),
    textField('legal', field('legalForm'), legalForm, setLegalForm, options),
    textField('registration', field('companyRegistrationNumber'), companyRegistrationNumber,
      setCompanyRegistrationNumber, options),
    { id: 'vat', kind: 'switchRow', label: field('vatRegistered'), checked: vatRegistered,
      run: busy ? undefined : () => setVatRegistered(!vatRegistered) },
    textField('vat-number', field('vatNumber'), vatNumber, next => {
      setVatNumber(next); if (next.trim()) setVatRegistered(true)
    }, options),
    textField('tax', field('taxId'), taxId, setTaxId, options),
    { id: 'default', kind: 'switchRow', label: field('isDefault'), checked: isDefault,
      run: busy ? undefined : () => setIsDefault(!isDefault) },
  ]
  if (notice?.kind === 'error') items.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: t('entities.errors.' + notice.key) })
  items.push({ id: 'save', kind: 'button', label: t('entities.actions.save'), primary: true, disabled: busy,
    run: () => void handleSubmit() }, { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: close })
  return <AdminContent {...frame} sheet={{ title: t('entities.addTitle'), items, close }} />
}
