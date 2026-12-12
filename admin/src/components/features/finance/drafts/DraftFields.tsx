import { useTranslation } from 'react-i18next'
import type { DraftBuffer } from '../../../../facades/finance-drafts/model'
import { draftAddressFields, draftCommercialFields, draftTextField } from '../../../../facades/finance-drafts/editor-presentation'
import { Section } from '../../../shared/PageBody'
import { FinanceFieldControl } from '../FinanceFieldControl'

export type DraftFieldProps = { buffer: DraftBuffer; disabled: boolean
  change: (path: string, value: string) => void; errors?: Record<string, string>
  fieldId?: (path: string) => string; previousCopy?: boolean }

export const DraftTextField = (props: DraftFieldProps & { path: string; label: string }) => {
  const { t } = useTranslation('finance')
  const field = draftTextField(props, props.path, props.label, t)
  return <FinanceFieldControl field={field} id={props.fieldId?.(field.id)} change={props.change} />
}

const DraftFieldGrid = ({ fields, change, fieldId }: Pick<DraftFieldProps, 'change' | 'fieldId'> & {
  fields: ReturnType<typeof draftAddressFields>
}) => <div className="grid min-w-0 max-w-3xl gap-4 sm:grid-cols-2">
  {fields.map(field => <FinanceFieldControl key={field.id} field={field} id={fieldId?.(field.id)} change={change}
    className={field.id.endsWith('.countryCode') || field.id.endsWith('.postalCode') ? '[&_.admin-input]:max-w-40' : undefined} />)}
</div>

export const DraftAddress = (props: DraftFieldProps & { owner: string }) => {
  const { t } = useTranslation('finance')
  return <DraftFieldGrid fields={draftAddressFields(props, props.owner, t)}
    change={props.change} fieldId={props.fieldId} />
}

export const DraftCommercial = (props: DraftFieldProps & { owner: string; title: string }) => {
  const { t } = useTranslation('finance')
  const model = draftCommercialFields(props, props.owner, t)
  return <Section title={props.title}>
    <DraftFieldGrid fields={model.fields} change={props.change} fieldId={props.fieldId} />
    <DraftFieldGrid fields={model.address} change={props.change} fieldId={props.fieldId} />
  </Section>
}
