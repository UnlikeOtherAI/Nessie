import { useTranslation } from 'react-i18next'
import { issuerSeriesPresentation } from '../../../../facades/finance-native-issuer/presentation'
import { Section } from '../../../shared/PageBody'
import { FinanceDataTable } from '../FinanceDataTable'
import { FinanceFieldControl } from '../FinanceFieldControl'
import type { IssuerEditor } from './IssuerFields'

export function useIssuerSeries(editor: IssuerEditor) {
  const { t } = useTranslation('financeNativeIssuer')
  const form = editor.draft.draft.series
  const model = issuerSeriesPresentation({
    values: form, rows: editor.series.data?.rows ?? [], canRead: Boolean(editor.discovery.data?.actions.view),
    canCreate: Boolean(editor.canCreateSeries), configured: Boolean(editor.draft.draft.base),
    loading: editor.series.isLoading,
    readError: editor.series.isError, pending: Boolean(editor.draft.draft.attempt), busy: editor.busy,
    conflict: editor.conflict, errors: editor.errors,
    issuingCountryCode: editor.draft.draft.form.country,
  }, t)
  return { form, model }
}

export const IssuerSeries = ({ editor }: { editor: IssuerEditor }) => {
  const { form, model } = useIssuerSeries(editor)
  const { inventory, create } = model
  return <div className="grid min-w-0 gap-6">
    {inventory ? <Section title={inventory.table.title} description={inventory.description}>
      {inventory.error ? <p role="alert">{inventory.error}</p>
        : <FinanceDataTable model={inventory.table} loading={inventory.loading} expandable={false} />}
    </Section> : null}
    {create ? <Section title={create.title} description={create.description}>
      <form className="grid min-w-0 gap-4" noValidate onSubmit={event => { event.preventDefault(); void editor.perform('series') }}>
        <fieldset className="grid min-w-0 max-w-2xl gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
          {create.fields.map(field => <FinanceFieldControl key={field.id} field={field} minHeight
            change={(id, value) => editor.changeSeries({ ...form, [id]: value })} />)}
        </fieldset>
        <button type="submit" className="admin-button admin-button-primary admin-button-wrap min-h-11 justify-self-start"
          disabled={create.submit.disabled}>{create.submit.label}</button>
      </form>
    </Section> : <p>{model.notice}</p>}
  </div>
}
