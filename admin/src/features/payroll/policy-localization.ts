import type { TFunction } from 'i18next'
import type { PayrollFactField } from '@nessie/schemas/finance-payroll-live'
import { regionalRefusalKeys } from './policy-refusal-keys'

type Translate = TFunction<'payrollPolicy'>

/** Preserve control values, including false and 0. Only display strings change with the locale. */
export function localizePayrollField(t: Translate, country: string, field: PayrollFactField) {
  const prefix = `fields.${country}.${field.key}`
  const options = field.options ?? (field.kind === 'boolean' ? [true, false] : [])
  return {
    ...field,
    label: t(`${prefix}.label`),
    help: t(`${prefix}.help`),
    choices: options.map(value => ({
      value,
      label: t(`${prefix}.choices.v${String(value).replaceAll('.', '_')}`),
    })),
  }
}

/** Unknown parser diagnostics can include internal identifiers and submitted values. */
export function localizePayrollRefusal(t: Translate, _country: string, reason: string) {
  const code = regionalRefusalKeys.get(reason) ?? (/^[a-z][a-z0-9_]*$/.test(reason) ? reason : undefined)
  return code ? t([`refusals.${code}`, 'refusals.unsupported_profile']) : t('refusals.unsupported_profile')
}
