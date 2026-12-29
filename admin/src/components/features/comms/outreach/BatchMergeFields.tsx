import { useTranslation } from 'react-i18next'
import {
  OUTREACH_BUILTIN_MERGE_KEYS, outreachMergeKeys, type MessageTemplate, type OutreachChannel,
} from '@nessie/schemas'

import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { SettingsRow } from '../../../shared/SettingsRows'
import { variantCells } from '../outreach-templates/template-model'
import type { MessageValue } from './MessageFields'

/** The values this message takes from its batch, separate from each person's CRM values. */
export const BatchMergeFields = ({ channel, disabled, fields, message, onBlur, onChange, templates }: {
  channel: OutreachChannel
  disabled: boolean
  fields: Record<string, string>
  message: MessageValue
  onBlur: () => void
  onChange: (fields: Record<string, string>) => void
  templates: readonly MessageTemplate[]
}) => {
  const { t } = useTranslation('commsOutreach')
  const template = templates.find((row) => row.id === message.templateId)
  // Never infer fields from the hidden own wording while the selected template is unavailable.
  if (message.templateId && !template) return null
  const variants = template ? variantCells(template).filter((cell) => cell.channel === channel)
    .flatMap((cell) => channel !== 'whatsapp' || cell.current.approvalState === 'approved'
      ? [cell.current] : cell.sending ? [cell.sending] : []) : []
  const keys = new Set(outreachMergeKeys(template ? variants
    .map((row) => `${row.subject ?? ''}\n${row.body}`).join('\n') : `${message.subject}\n${message.body}`))
  const definitions = template
    ? template.mergeFields.filter((field) => field.source === 'custom' && keys.has(field.key))
    : [...keys].filter((key) => !(OUTREACH_BUILTIN_MERGE_KEYS as readonly string[]).includes(key))
      .map((key) => ({ key, label: key }))
  if (definitions.length === 0) return null
  const changeValue = (key: string, value: string) => onChange(Object.fromEntries(definitions
    .map((field) => [field.key, field.key === key ? value : fields[field.key] ?? ''])
    .filter(([, value]) => value !== '')))
  return (
    <SettingsRow description={t('setup.fieldsHelp')} layout="stacked" title={t('setup.fields')}>
      <div className="grid w-full max-w-2xl gap-3 sm:grid-cols-2" onBlur={onBlur}>
        {definitions.map((field) => (
          <FormField key={field.key} label={field.label}>
            <Input disabled={disabled} maxLength={500}
              onChange={(event) => changeValue(field.key, event.target.value)}
              value={fields[field.key] ?? ''} />
          </FormField>
        ))}
      </div>
    </SettingsRow>
  )
}
