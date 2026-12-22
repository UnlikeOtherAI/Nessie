import { useTranslation } from 'react-i18next'
import { getFinanceInvoicingJurisdiction } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { inferTerritoryForCountry } from '../../../../facades/finance-native-issuer/appearance-model'
import type { issuerFormPresentation } from '../../../../facades/finance-native-issuer/presentation'
import type { useIssuerEditor } from '../../../../facades/finance-native-issuer/useIssuerEditor'
import { Checkbox } from '../../../primitives/Checkbox'
import { Section } from '../../../shared/PageBody'
import { FinanceFieldControl } from '../FinanceFieldControl'
import { IssuerJurisdictionCard } from './IssuerJurisdictionCard'

export type IssuerEditor = ReturnType<typeof useIssuerEditor>
type Model = ReturnType<typeof issuerFormPresentation>
type Registration = Model['registrations'][number]

const Registrations = ({ editor, model }: { editor: IssuerEditor; model: Registration }) => {
  const rows = editor.draft.draft.form[model.id]
  return <Section title={model.title}>
    {model.rows.map(({ index, fields, remove }) => <div key={index} className="grid min-w-0 gap-3 sm:grid-cols-[1fr_1fr_auto]">
      {fields.map(field => <FinanceFieldControl key={field.id} field={field} minHeight change={(part, value) =>
        editor.change(model.id, rows.map((row, at) => at === index ? { ...row, [part]: value } : row))} />)}
      <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start sm:self-end"
        disabled={remove.disabled} aria-label={remove.accessibleLabel}
        onClick={() => editor.change(model.id, rows.filter((_, at) => at !== index))}>{remove.label}</button>
    </div>)}
    {model.add ? <button type="button"
      className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
      onClick={() => editor.change(model.id, [...rows, { scheme: '', value: '' }])}>{model.add.label}</button> : null}
  </Section>
}

export const IssuerIdentityFields = ({ editor, model }: { editor: IssuerEditor; model: Model }) => {
  const { t } = useTranslation('financeNativeIssuer')
  const form = editor.draft.draft.form
  const disabled = !editor.canConfigure || editor.busy
  return <div className="grid min-w-0 gap-6">
    <IssuerFormSection model={model.identity} change={editor.change} />
    {model.registrations.map(section => <Registrations key={section.id} editor={editor} model={section} />)}
    <IssuerFormSection model={model.commercial} change={editor.change} />
    <div className="grid max-w-3xl gap-2">
      {form.country === 'SE' || form.fTaxApproved ? (
        <Checkbox
          checked={form.fTaxApproved}
          disabled={disabled}
          label={t('fields.fTaxApproved')}
          onChange={value => editor.change('fTaxApproved', value)}
        />
      ) : null}
      <Checkbox
        checked={form.inLiquidation}
        disabled={disabled}
        label={t('fields.inLiquidation')}
        onChange={value => editor.change('inLiquidation', value)}
      />
    </div>
  </div>
}

export function issuerTaxChange(editor: IssuerEditor) {
  return (id: Parameters<IssuerEditor['change']>[0], value: string) => {
    if (id === 'country' && value) {
      const spec = getFinanceInvoicingJurisdiction(value)
      if (spec) {
        // Reset country-dependent tax/territory/locale defaults when changing jurisdiction on an unbound ledger.
        editor.changeMany({
          country: value,
          currency: spec.currency,
          establishedCountry: value,
          addressCountry: value,
          territory: inferTerritoryForCountry(value),
          rules: `v2:${spec.countryCode}`,
          regime: 'ordinary',
          documentLocale: '',
          ...(value !== 'GB' ? { ukMethod: '', ukFrom: '', ukEnd: 'open', ukUntil: '' } : {}),
        })
        return
      }
    }
    editor.change(id, value as never)
  }
}

export const IssuerTaxFields = ({ editor, model }: { editor: IssuerEditor; model: Model }) => {
  const form = editor.draft.draft.form
  const handleTaxChange = issuerTaxChange(editor)
  return <div className="grid min-w-0 gap-6">
    {form.country ? <IssuerJurisdictionCard countryCode={form.country} /> : null}
    {model.tax.map(section => <IssuerFormSection key={section.title} model={section} change={handleTaxChange} />)}
  </div>
}

const IssuerFormSection = ({ model, change }: { model: Model['tax'][number]; change: (id: Model['tax'][number]['fields'][number]['id'], value: string) => void }) =>
  <Section title={model.title} description={model.description}>
    <div className="grid min-w-0 max-w-3xl gap-4 sm:grid-cols-2">
      {model.fields.map(field => <FinanceFieldControl key={field.id} field={field}
        className={['postalCode'].includes(field.id) ? '[&_.admin-input]:max-w-40' : undefined}
        id={'native-issuer-' + field.id} minHeight change={change} />)}
    </div>
    {model.notice ? <p className="text-sm text-[color:var(--tx2)]">{model.notice}</p> : null}
  </Section>
