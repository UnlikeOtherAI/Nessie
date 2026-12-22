import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  EU_UK_COUNTRY_CODES,
  defaultCurrencyForCountry,
  type EuUkCountryCode,
  type FinanceEntityCreateInput,
  type FinanceEntityKind,
} from '../../../../facades/finance-entities/api'
import { Button } from '../../../primitives/Button'
import { Checkbox } from '../../../primitives/Checkbox'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

export const FORM_ENTITY_KINDS: readonly Exclude<FinanceEntityKind, 'branch'>[] = [
  'company',
  'sole_trader',
  'partnership',
  'personal',
]

type FormErrors = {
  name?: string
  currency?: string
}

type FinanceEntityFormProps = {
  busy: boolean
  isFirst: boolean
  error?: string
  onCancel: () => void
  onSubmit: (input: FinanceEntityCreateInput) => Promise<void>
}

export function useEntityForm(isFirst: boolean, onSubmit: FinanceEntityFormProps['onSubmit']) {
  const { t, i18n } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [name, setName] = useState('')
  const [countryCode, setCountryCode] = useState<EuUkCountryCode>('GB')
  const [entityKind, setEntityKind] = useState<Exclude<FinanceEntityKind, 'branch'>>('company')
  const [currency, setCurrency] = useState(() => defaultCurrencyForCountry('GB'))
  const [currencyEdited, setCurrencyEdited] = useState(false)
  const [legalForm, setLegalForm] = useState('')
  const [vatRegistered, setVatRegistered] = useState(false)
  const [vatNumber, setVatNumber] = useState('')
  const [companyRegistrationNumber, setCompanyRegistrationNumber] = useState('')
  const [taxId, setTaxId] = useState('')
  const [isDefault, setIsDefault] = useState(isFirst)
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({})

  const countryOptions = useMemo(() => {
    let displayNames: Intl.DisplayNames | undefined
    try {
      displayNames = new Intl.DisplayNames([i18n.language], { type: 'region' })
    } catch {
      displayNames = undefined
    }
    return EU_UK_COUNTRY_CODES.map((code) => ({
      code,
      label: `${displayNames?.of(code) ?? code} (${code})`,
    })).sort((a, b) => a.label.localeCompare(b.label, i18n.language))
  }, [i18n.language])

  const handleCountryChange = (next: EuUkCountryCode) => {
    setCountryCode(next)
    if (!currencyEdited) setCurrency(defaultCurrencyForCountry(next))
  }

  const handleSubmit = async () => {
    const trimmedName = name.trim()
    const trimmedCurrency = currency.trim().toUpperCase()
    const nextErrors: FormErrors = {}
    if (!trimmedName) nextErrors.name = t('entities.validation.nameRequired')
    if (!/^[A-Z]{3}$/.test(trimmedCurrency)) nextErrors.currency = t('entities.validation.currencyInvalid')
    setFieldErrors(nextErrors)
    if (nextErrors.name || nextErrors.currency) return

    const optional = (value: string) => value.trim() || null
    await onSubmit({
      name: trimmedName,
      entityKind,
      countryCode,
      currency: trimmedCurrency,
      legalForm: optional(legalForm),
      vatRegistered,
      vatNumber: optional(vatNumber),
      companyRegistrationNumber: optional(companyRegistrationNumber),
      taxId: optional(taxId),
      fiscalYearStartMonth: 1,
      fiscalYearStartDay: 1,
      reportingTimezone: 'UTC',
      isDefault,
    })
  }

  return { t, common, name, setName, countryCode, entityKind, setEntityKind, currency, setCurrency,
    setCurrencyEdited, legalForm, setLegalForm, vatRegistered, setVatRegistered, vatNumber, setVatNumber,
    companyRegistrationNumber, setCompanyRegistrationNumber, taxId, setTaxId, isDefault, setIsDefault, fieldErrors,
    setFieldErrors, countryOptions, handleCountryChange, handleSubmit }
}

export function FinanceEntityForm({ busy, isFirst, error, onCancel, onSubmit }: FinanceEntityFormProps) {
  const { t, common, name, setName, countryCode, entityKind, setEntityKind, currency, setCurrency,
    setCurrencyEdited, legalForm, setLegalForm, vatRegistered, setVatRegistered, vatNumber, setVatNumber,
    companyRegistrationNumber, setCompanyRegistrationNumber, taxId, setTaxId, isDefault, setIsDefault, fieldErrors,
    setFieldErrors, countryOptions, handleCountryChange, handleSubmit } = useEntityForm(isFirst, onSubmit)
  return (
    <form
      className="admin-card grid max-w-2xl gap-4 p-4"
      data-finance-entity-form
      noValidate
      onSubmit={(event) => { event.preventDefault(); void handleSubmit() }}
    >
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('entities.addTitle')}</h3>
      <div className="finance-field-row">
        <FormField className="finance-field" error={fieldErrors.name} label={t('entities.fields.name')} required>
          <Input
            disabled={busy}
            maxLength={160}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }))
            }}
          />
        </FormField>
        <FormField className="finance-field" label={t('entities.fields.country')} required>
          <Select
            disabled={busy}
            value={countryCode}
            onChange={(event) => handleCountryChange(event.target.value as EuUkCountryCode)}
          >
            {countryOptions.map((option) => (
              <option key={option.code} value={option.code}>{option.label}</option>
            ))}
          </Select>
        </FormField>
      </div>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('entities.fields.kind')} required>
          <Select
            disabled={busy}
            value={entityKind}
            onChange={(event) => setEntityKind(event.target.value as Exclude<FinanceEntityKind, 'branch'>)}
          >
            {FORM_ENTITY_KINDS.map((kind) => (
              <option key={kind} value={kind}>{t(`entities.kinds.${kind}`)}</option>
            ))}
          </Select>
        </FormField>
        <FormField className="finance-field" error={fieldErrors.currency} label={t('entities.fields.currency')} required>
          <Input
            disabled={busy}
            maxLength={3}
            mono
            value={currency}
            onChange={(event) => {
              setCurrencyEdited(true)
              setCurrency(event.target.value.toUpperCase())
              if (fieldErrors.currency) setFieldErrors((prev) => ({ ...prev, currency: undefined }))
            }}
          />
        </FormField>
      </div>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('entities.fields.legalForm')}>
          <Input
            disabled={busy}
            maxLength={80}
            value={legalForm}
            onChange={(event) => setLegalForm(event.target.value)}
          />
        </FormField>
        <FormField className="finance-field" label={t('entities.fields.companyRegistrationNumber')}>
          <Input
            disabled={busy}
            maxLength={80}
            mono
            value={companyRegistrationNumber}
            onChange={(event) => setCompanyRegistrationNumber(event.target.value)}
          />
        </FormField>
      </div>
      <div className="grid gap-2">
        <Checkbox
          checked={vatRegistered}
          disabled={busy}
          label={t('entities.fields.vatRegistered')}
          onChange={setVatRegistered}
        />
      </div>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('entities.fields.vatNumber')}>
          <Input
            disabled={busy}
            maxLength={80}
            mono
            value={vatNumber}
            onChange={(event) => {
              const next = event.target.value
              setVatNumber(next)
              if (next.trim().length > 0 && !vatRegistered) setVatRegistered(true)
            }}
          />
        </FormField>
        <FormField className="finance-field" label={t('entities.fields.taxId')}>
          <Input
            disabled={busy}
            maxLength={80}
            mono
            value={taxId}
            onChange={(event) => setTaxId(event.target.value)}
          />
        </FormField>
      </div>
      <Checkbox
        checked={isDefault}
        disabled={busy}
        label={t('entities.fields.isDefault')}
        onChange={setIsDefault}
      />
      {error && (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-11" loading={busy} type="submit" variant="primary">
          {t('entities.actions.save')}
        </Button>
        <Button className="min-h-11" disabled={busy} onClick={onCancel} variant="secondary">
          {common('cancel')}
        </Button>
      </div>
    </form>
  )
}
