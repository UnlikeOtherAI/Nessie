import { useTranslation } from 'react-i18next'
import {
  normalizeOutreachTokens,
  OUTREACH_BODY_LIMITS,
  OUTREACH_LIMITS,
  outreachMalformedTokens,
  type MessageTemplate,
  type OutreachChannel,
} from '@nessie/schemas'

import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { QueryState, type QueryStateProps } from '../../../shared/QueryState'
import { EmailComposer } from '../../../shared/email-composer/EmailComposer'
import { ComposerSignature } from '../../email-signatures/ComposerSignature'
import { FIELD_EXAMPLE } from './outreach-model'

const CommsEndpointSignature = ({ address, endpointId }: { address: string; endpointId: string }) => {
  const endpoints = useCommsEndpoints()
  const mailbox = endpoints.data?.endpoints.find((endpoint) => endpoint.id === endpointId)?.mailboxConnectionId
  return <ComposerSignature accountId={mailbox ? `mailbox:${mailbox}` : null} address={address} />
}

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
 * each person. An email is the shared email composer, signed as the person who
 * presses Send signs it. A WhatsApp batch outside the 24-hour window may only
 * send a template Meta approved, so on WhatsApp there is no "write my own".
 */
export const MessageFields = ({ channel, disabled = false, endpoint = null, errors, onChange, templates, value }: {
  channel: OutreachChannel | null
  disabled?: boolean
  /** The account it leaves from, whose signature an email carries. */
  endpoint?: { address: string; id: string } | null
  /** Shown once the person tried to go on: the field that holds them back says why. */
  errors: boolean
  onChange: (next: MessageValue) => void
  templates: QueryStateProps['query'] & { data: readonly MessageTemplate[] | undefined }
  value: MessageValue
}) => {
  const { t } = useTranslation('commsOutreach')
  const { t: common } = useTranslation('common')
  const { t: library } = useTranslation('outreachTemplates')
  const problem = errors ? messageProblem(value, channel) : null
  const own = !value.templateId
  const limit = channel ? OUTREACH_BODY_LIMITS[channel] : OUTREACH_LIMITS.smsBodyCharacters
  const bodyError = problem === 'body' ? common('required') : problem === 'braces'
    ? t('message.braces', { ...FIELD_EXAMPLE, tokens: outreachMalformedTokens(value.body).join(', ') })
    : undefined
  const help = t('message.bodyHelp', { ...FIELD_EXAMPLE, limit, used: value.body.length })
  return (
    <div className="grid gap-4">
      <QueryState className="py-2" errorLabel={library('list.loadFailed')} loadingLabel={library('list.loading')}
        query={templates} retryLabel={t('new.retryTemplates')}>
        {() => (
          <FormField error={problem === 'template' ? t('message.templateRequired') : undefined}
            help={channel === 'whatsapp' ? t('message.whatsappHelp') : t('message.templateHelp')}
            label={t('message.template')}>
            <Select disabled={disabled} value={value.templateId ?? ''}
              onChange={(event) => onChange({ ...value, templateId: event.target.value || null })}>
              {value.templateId && !templates.data?.some(row => row.id === value.templateId) && (
                <option disabled value={value.templateId}>{t('message.unavailable')}</option>
              )}
              <option value="">{channel === 'whatsapp' ? t('message.chooseTemplate') : t('message.ownWords')}</option>
              {templates.data?.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
            </Select>
          </FormField>
        )}
      </QueryState>
      {own && channel === 'email' ? (
        <EmailComposer
          body={{ error: bodyError, help, label: t('message.body'), maxLength: limit, normalize: normalizeOutreachTokens,
            onChange: (body) => onChange({ ...value, body }), placeholder: t('message.bodyPlaceholder', FIELD_EXAMPLE),
            value: value.body }}
          disabled={disabled}
          fields={[{ key: 'subject', label: t('message.subject'), value: value.subject, required: true,
            error: problem === 'subject' ? common('required') : undefined, maxLength: OUTREACH_LIMITS.subjectCharacters,
            onChange: (subject) => onChange({ ...value, subject }) }]}
          signature={endpoint
            ? <CommsEndpointSignature address={endpoint.address} endpointId={endpoint.id} /> : undefined}
          testId="outreach-email-composer"
        />
      ) : own && channel !== 'whatsapp' ? (
        <FormField error={bodyError} help={help} label={t('message.body')} required>
          <Textarea disabled={disabled} maxLength={limit}
            onChange={(event) => onChange({ ...value, body: event.target.value })} placeholder={t('message.bodyPlaceholder', FIELD_EXAMPLE)} rows={5} value={value.body} />
        </FormField>
      ) : null}
    </div>
  )
}
