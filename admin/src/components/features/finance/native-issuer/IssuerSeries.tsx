import { useTranslation } from 'react-i18next'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import type { IssuerEditor } from './IssuerFields'

export const IssuerSeries = ({ editor }: { editor: IssuerEditor }) => {
  const { t } = useTranslation('financeNativeIssuer')
  const form = editor.draft.draft.series
  const rows = editor.series.data?.rows ?? []
  return <div className="grid min-w-0 gap-6">
    {editor.discovery.data?.actions.view ? <Section title={t('seriesTitle')} description={t('seriesCoverage')}>
      {editor.series.isError ? <p role="alert">{t('unavailable')}</p> : <DataTable expandable={false}
        label={t('seriesTitle')} rows={rows} rowKey={row => row.id} loading={editor.series.isLoading}
        empty={<p>{t('noSeries')}</p>} columns={[
          { key: 'kind', header: t('fields.kind'), render: row => t('options.kind.' + row.kind) },
          { key: 'prefix', header: t('fields.prefix'), render: row => row.prefix || t('noPrefix') },
          { key: 'nextNumber', header: t('nextNumber'), render: row => row.nextNumber },
        ]} />}
    </Section> : null}
    {editor.canCreateSeries ? <Section title={t('createSeries')} description={t('seriesHint')}>
      <form className="grid min-w-0 gap-4" noValidate onSubmit={event => { event.preventDefault(); void editor.perform('series') }}>
        <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={editor.busy || Boolean(editor.draft.draft.attempt)}>
          <FormField label={t('fields.kind')} error={editor.errors.kind ? t('invalidField') : undefined}>
            <Select className="min-h-11" value={form.kind}
              onChange={event => editor.changeSeries({ ...form, kind: event.target.value as typeof form.kind })}>
              <option value="">{t('missing')}</option>
              <option value="invoice">{t('options.kind.invoice')}</option><option value="credit">{t('options.kind.credit')}</option>
            </Select>
          </FormField>
          {(['prefix', 'firstNumber'] as const).map(field => <FormField key={field} label={t('fields.' + field)}
            error={editor.errors[field] ? t('invalidField') : undefined}>
            <Input className="min-h-11" value={form[field]} inputMode={field === 'firstNumber' ? 'numeric' : 'text'}
              onChange={event => editor.changeSeries({ ...form, [field]: event.target.value })} />
          </FormField>)}
        </fieldset>
        <button type="submit" className="admin-button admin-button-primary admin-button-wrap min-h-11 justify-self-start"
          disabled={editor.busy || Boolean(editor.draft.draft.attempt) || editor.conflict}>{t('createSeries')}</button>
      </form>
    </Section> : <p>{t(editor.draft.draft.base ? 'seriesDenied' : 'configureFirst')}</p>}
  </div>
}
