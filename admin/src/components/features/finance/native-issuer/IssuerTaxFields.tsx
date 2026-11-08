import { useTranslation } from 'react-i18next'
import { Section } from '../../../shared/PageBody'
import { IssuerChoice, IssuerText, type IssuerEditor } from './IssuerFields'

export const IssuerTaxFields = ({ editor }: { editor: IssuerEditor }) => {
  const { t } = useTranslation('financeNativeIssuer')
  const form = editor.draft.draft.form
  const policyEvidence = editor.draft.draft.base?.commercialProfile?.ukTaxPointBasis?.evidenceReference
  return <div className="grid min-w-0 gap-6">
    <Section title={t('countryAndRules')} description={t('countryHint')}>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <IssuerText editor={editor} field="country" /><IssuerText editor={editor} field="currency" />
        <IssuerText editor={editor} field="establishedCountry" />
        <IssuerChoice editor={editor} field="territory" options={['great_britain', 'czech_republic', 'northern_ireland', 'other']} />
        <IssuerChoice editor={editor} field="rules" options={['GB', 'CZ', ...(form.rules === 'retained' ? ['retained'] : [])]} />
        <IssuerChoice editor={editor} field="regime"
          options={['ordinary', 'cash_accounting', 'flat_rate', 'margin', 'vat_group', 'self_billing', 'other']} />
      </div>
      <p className="text-sm text-[color:var(--tx2)]">{t('supportedBounds')}</p>
    </Section>
    <Section title={t('vat')} description={t('datedHint')}>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <IssuerChoice editor={editor} field="vatStatus" options={['non_registered', 'registered', 'identified_person', 'unknown']} />
        <IssuerText editor={editor} field="vatFrom" type="date" />
        <IssuerChoice editor={editor} field="vatEnd" options={['open', 'dated']} />
        {form.vatEnd === 'dated' ? <IssuerText editor={editor} field="vatUntil" type="date" /> : null}
      </div>
    </Section>
    {form.country === 'GB' || form.ukMethod ? <Section title={t('ukTaxPoint')} description={t('ukHint')}>
      <p>{t(policyEvidence ? 'evidenceRetained' : 'evidenceMissing')}</p>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <IssuerChoice editor={editor} field="ukMethod" options={['invoice_within_14_days', 'elected_basic']}
          disabled={!policyEvidence} />
        {form.ukMethod ? <>
          <IssuerText editor={editor} field="ukFrom" type="date" />
          <IssuerChoice editor={editor} field="ukEnd" options={['open', 'dated']} />
          {form.ukEnd === 'dated' ? <IssuerText editor={editor} field="ukUntil" type="date" /> : null}
        </> : null}
      </div>
    </Section> : null}
  </div>
}
