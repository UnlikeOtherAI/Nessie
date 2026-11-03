import { useTranslation } from 'react-i18next'
import {
  OUTREACH_BODY_LIMITS,
  OUTREACH_LIMITS,
  outreachMalformedTokens,
  type MessageTemplate,
  type OutreachChannel,
} from '@nessie/schemas'

import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { FIELD_EXAMPLE } from './outreach-model'

/** What a batch says: one of the team's templates, or its own words (with a subject when it is an email). */
export type MessageValue = { body: string; subject: string; templateId: string | null }

/** Why the message cannot go as it stands, or null when it can. */
export const messageProblem = (value: MessageValue, channel: OutreachChannel | null):
'body' | 'braces' | 'subject' | 'template' | null => {
  if (value.templateId) return null
  if (channel === 'whatsapp') return 'template'
  if (!value.body.trim()) return 'body'
  if (outreachMalformedTokens(value.body).length > 0) return 'braces'
  if (channel === 'email' && !value.subject.trim()) return 'subject'
  return null
}

/**
 * The message a batch sends, as a person writes it: pick a saved template, or
 * write it here with `{{first_name}}` and other fields that are filled in for
 * each person. A WhatsApp batch outside the 24-hour window may only send a
 * template Meta approved, so on WhatsApp there is no "write my own".
 */
export const MessageFields = ({ channel, disabled = false, errors, onChange, templates, value }: {
  channel: OutreachChannel | null
  disabled?: boolean
  /** Shown once the person tried to go on: the field that holds them back says why. */
  errors: boolean
  onChange: (next: MessageValue) => void
  templates: readonly MessageTemplate[]
  value: MessageValue
}) => {
  const { t } = useTranslation('commsOutreach')
  const { t: common } = useTranslation('common')
  const problem = errors ? messageProblem(value, channel) : null
  const own = !value.templateId
  const limit = channel ? OUTREACH_BODY_LIMITS[channel] : OUTREACH_LIMITS.smsBodyCharacters
  return (
    <div className="grid gap-4">
      <FormField error={problem === 'template' ? t('message.templateRequired') : undefined}
        help={channel === 'whatsapp' ? t('message.whatsappHelp') : t('message.templateHelp')} label={t('message.template')}>
        <Select disabled={disabled} onChange={(event) => onChange({ ...value, templateId: event.target.value || null })}
          value={value.templateId ?? ''}>
          <option value="">{channel === 'whatsapp' ? t('message.chooseTemplate') : t('message.ownWords')}</option>
          {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
        </Select>
      </FormField>
      {own && channel !== 'whatsapp' ? (
        <>
          {channel === 'email' ? (
            <FormField error={problem === 'subject' ? common('required') : undefined} label={t('message.subject')} required>
              <Input disabled={disabled} maxLength={OUTREACH_LIMITS.subjectCharacters}
                onChange={(event) => onChange({ ...value, subject: event.target.value })} value={value.subject} />
            </FormField>
          ) : null}
          <FormField
            error={problem === 'body' ? common('required') : problem === 'braces'
              ? t('message.braces', { ...FIELD_EXAMPLE, tokens: outreachMalformedTokens(value.body).join(', ') })
              : undefined}
            help={t('message.bodyHelp', { ...FIELD_EXAMPLE, limit, used: value.body.length })}
            label={t('message.body')}
            required
          >
            <Textarea disabled={disabled} maxLength={limit} onChange={(event) => onChange({ ...value, body: event.target.value })}
              placeholder={t('message.bodyPlaceholder', FIELD_EXAMPLE)} rows={5} value={value.body} />
          </FormField>
        </>
      ) : null}
    </div>
  )
}
