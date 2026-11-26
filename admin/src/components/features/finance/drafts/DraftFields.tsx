import { draftFieldLabels } from './labels'
import { useTranslation } from 'react-i18next'
import type { DraftBuffer } from '../../../../facades/finance-drafts/model'
import { addressFields, commercialFields, fieldText } from '../../../../facades/finance-drafts/model'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
export type DraftFieldProps = { buffer: DraftBuffer; disabled: boolean;
  change: (path: string, value: string) => void; errors?: Record<string, string>;
  fieldId?: (path: string) => string; previousCopy?: boolean }
export const DraftTextField = ({ buffer, disabled, change, errors, fieldId, path, label }: DraftFieldProps
  & { path: string; label: string }) => {
  const { t } = useTranslation('finance')
  const source = path.split('.').reduce<unknown>((value, key) => value && typeof value === 'object'
    ? (value as Record<string, unknown>)[key] : null, buffer.base)
  const kind = source && typeof source === 'object' && 'source' in source
    ? (source.source as { kind: string }).kind : 'entered'
  const provenance = Object.hasOwn(buffer.edits, path) ? 'entered' : kind
  const Control = path === 'terms' ? Textarea : Input
  const help = [path.endsWith('.countryCode') ? t('drafts.countryHint') : !disabled && path.endsWith('.legalName')
    ? t('drafts.nameHint') : null, provenance === 'crm' ? t('drafts.provenance.crm')
      : provenance === 'file' ? t('drafts.provenance.file') : null].filter(Boolean).join(' ')
  return <FormField label={label} id={fieldId?.(path)} error={errors?.[path]}
    help={help || undefined}>
    <Control disabled={disabled} value={fieldText(buffer, path)} onChange={event => change(path, event.target.value)} />
  </FormField>
}
export const DraftAddress = (props: DraftFieldProps & { owner: string }) => {
  const { t } = useTranslation('finance')
  const address = props.owner.split('.').reduce<unknown>((value, key) => value && typeof value === 'object'
    ? (value as Record<string, unknown>)[key] : null, props.buffer.base) as {
      address?: { lines?: { value: string }[] }
    } | null
  return <div className="grid min-w-0 gap-4 sm:grid-cols-2">
    {addressFields.map(key => {
      const path = props.owner + '.address.' + key
      const line = key === 'line1' ? 0 : key === 'line2' ? 1 : null
      if (line !== null) return <FormField key={key} label={t(draftFieldLabels[key])}
        id={props.fieldId?.(path)} error={props.errors?.[path]}>
        <Input disabled={props.disabled} value={props.buffer.edits[path] ?? address?.address?.lines?.[line]?.value ?? ''}
          onChange={event => props.change(path, event.target.value)} /></FormField>
      return <DraftTextField {...props} key={key} path={path} label={t(draftFieldLabels[key])} />
    })}
  </div>
}
export const DraftCommercial = (props: DraftFieldProps & { owner: string; title: string }) => {
  const { t } = useTranslation('finance')
  return <Section title={props.title}>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">{commercialFields.map(key => <DraftTextField {...props}
      key={key} path={props.owner + '.' + key} label={t(key === 'legalName' && props.owner !== 'issuerIntent'
        ? props.previousCopy ? 'drafts.nameInUnsavedChanges' : 'drafts.nameOnDraft' : draftFieldLabels[key])} />)}</div>
    <DraftAddress {...props} />
  </Section>
}
