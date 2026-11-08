import { useTranslation } from 'react-i18next'
import type { useIssuerEditor } from '../../../../facades/finance-native-issuer/useIssuerEditor'
import type { IssuerField } from '../../../../facades/finance-native-issuer/model'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'

export type IssuerEditor = ReturnType<typeof useIssuerEditor>
type TextField = Exclude<IssuerField, 'registrations' | 'taxRegistrations' | 'rules' | 'vatEnd' | 'ukEnd'>
export const IssuerText = ({ editor, field, type = 'text' }: { editor: IssuerEditor; field: TextField; type?: 'text' | 'date' }) => {
  const { t } = useTranslation('financeNativeIssuer')
  return <FormField label={t('fields.' + field)} id={'native-issuer-' + field}
    error={editor.errors[field] ? t('invalidField') : undefined}>
    <Input className="min-h-11" value={editor.draft.draft.form[field]} type="text"
      inputMode={type === 'date' ? 'numeric' : 'text'} disabled={!editor.canConfigure}
      onChange={event => editor.change(field, event.target.value)} />
  </FormField>
}
export const IssuerChoice = ({ editor, field, options, disabled = false }: {
  editor: IssuerEditor; field: TextField | 'rules' | 'vatEnd' | 'ukEnd'; options: readonly string[]; disabled?: boolean
}) => {
  const { t } = useTranslation('financeNativeIssuer')
  const value = editor.draft.draft.form[field]
  return <FormField label={t('fields.' + field)} id={'native-issuer-' + field}
    error={editor.errors[field] ? t('invalidField') : undefined}>
    <Select className="min-h-11" value={value} disabled={disabled || !editor.canConfigure}
      onChange={event => editor.change(field, event.target.value)}>
      <option value="">{t('missing')}</option>
      {options.map(option => <option key={option} value={option}>{t('options.' + field + '.' + option)}</option>)}
      {value && !options.includes(value) ? <option value={value}>{t('retainedUnsupported')}</option> : null}
    </Select>
  </FormField>
}
const Registrations = ({ editor, field }: {
  editor: IssuerEditor; field: 'registrations' | 'taxRegistrations'
}) => {
  const { t } = useTranslation('financeNativeIssuer')
  const rows = editor.draft.draft.form[field]
  return <Section title={t('fields.' + field)}>
    {rows.map((row, index) => <div key={index} className="grid min-w-0 gap-3 sm:grid-cols-[1fr_1fr_auto]">
      {(['scheme', 'value'] as const).map(part => <FormField key={part} label={t('registration.' + part, { number: index + 1 })}
        error={editor.errors[field] ? t('invalidField') : undefined}>
        <Input className="min-h-11" value={row[part]} disabled={!editor.canConfigure} onChange={event =>
          editor.change(field, rows.map((item, at) => at === index
            ? { ...item, [part]: event.target.value } : item))} />
      </FormField>)}
      <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 sm:self-end"
        disabled={!editor.canConfigure} aria-label={t('registration.remove', { number: index + 1 })}
        onClick={() => editor.change(field, rows.filter((_, at) => at !== index))}>{t('remove')}</button>
    </div>)}
    {editor.canConfigure && rows.length < 20 ? <button type="button"
      className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
      onClick={() => editor.change(field, [...rows, { scheme: '', value: '' }])}>{t('registration.add')}</button> : null}
  </Section>
}
export const IssuerIdentityFields = ({ editor }: { editor: IssuerEditor }) => {
  const { t } = useTranslation('financeNativeIssuer')
  return <div className="grid min-w-0 gap-6">
    <Section title={t('identity')}><div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <IssuerText editor={editor} field="legalName" />
      <IssuerChoice editor={editor} field="legalForm" options={['uk_private_limited', 'cz_sro', 'other']} />
      {(['address1', 'address2', 'address3', 'address4', 'locality', 'region', 'postalCode', 'addressCountry'] as const)
        .map(field => <IssuerText key={field} editor={editor} field={field} />)}
    </div></Section>
    <Registrations editor={editor} field="registrations" />
    <Registrations editor={editor} field="taxRegistrations" />
    <Section title={t('commercial')}><div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <IssuerText editor={editor} field="contact" /><IssuerText editor={editor} field="registerEntry" />
    </div></Section>
  </div>
}
