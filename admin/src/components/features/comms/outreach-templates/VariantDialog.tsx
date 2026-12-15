import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  normalizeOutreachTokens,
  OUTREACH_BODY_LIMITS,
  OUTREACH_BUILTIN_MERGE_KEYS,
  OUTREACH_LIMITS,
  type MessageTemplate,
  type OutreachChannel,
} from '@nessie/schemas'

import { useWriteOutreachVariant } from '../../../../facades/comms-outreach-templates/hooks'
import { Notice } from '../../../primitives/Notice'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { EmailComposer } from '../../../shared/email-composer/EmailComposer'
import { CLIENT_LANGUAGE_CHOICES, languageName } from '../LanguagePicker'
import { SmsSegmentEstimate } from '../SmsSegmentEstimate'
import { useTemplateRefusal } from './template-errors'
import { missingLanguages, variantCells, type VariantCell } from './template-model'

/**
 * One channel × language's wording, written or changed. For WhatsApp the
 * dialog says what saving means once Meta has the wording: a new draft that
 * needs approval again, while the approved words keep going out.
 */
export const VariantDialog = ({ canWrite, cell, channel, onClose, template }: {
  canWrite: boolean
  /** The wording being changed; absent, a new language is being written for `channel`. */
  cell: VariantCell | null
  channel: OutreachChannel
  onClose: () => void
  template: MessageTemplate
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const write = useWriteOutreachVariant()
  const formId = useId()
  const free = missingLanguages(variantCells(template), channel, CLIENT_LANGUAGE_CHOICES)
  const [language, setLanguage] = useState(cell?.language
    ?? (free.includes(template.defaultLanguage) ? template.defaultLanguage : free[0] ?? template.defaultLanguage))
  const [subject, setSubject] = useState(cell?.current.subject ?? '')
  const [body, setBody] = useState(cell?.current.body ?? '')
  const [error, setError] = useState('')
  const limit = OUTREACH_BODY_LIMITS[channel]
  const withMeta = channel === 'whatsapp' && cell !== null && cell.current.approvalState !== 'draft'
  const fields = [...OUTREACH_BUILTIN_MERGE_KEYS, ...template.mergeFields.map((field) => field.key)]
  const ready = Boolean(body.trim()) && body.length <= limit && (channel !== 'email' || Boolean(subject.trim()))
  const fieldsHelp = t('variant.fieldsHelp', { fields: fields.map((key) => `{{${key}}}`).join(', ') })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!canWrite || !ready) return
    setError('')
    write.mutateAsync({ id: template.id, variant: { body: body.trim(), channel, language,
      ...(channel === 'email' ? { subject: subject.trim() } : {}) } })
      .then(onClose)
      .catch((failure: unknown) => setError(refusal(failure, t('variant.failed'))))
  }

  return (
    <Dialog
      description={canWrite ? t('variant.lead', { channel: t(`channels.${channel}`) }) : undefined}
      dismissDisabled={write.isPending}
      footer={canWrite ? (
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={write.isPending} onClick={onClose}
            type="button">{t('actions.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={write.isPending || !ready} form={formId}
            type="submit">{withMeta ? t('variant.saveNewDraft') : t('variant.save')}</button>
        </FormActions>
      ) : undefined}
      onClose={onClose}
      open
      size="lg"
      title={!canWrite && cell ? `${t(`channels.${channel}`)} · ${languageName(cell.language, i18n.language)}` : cell
        ? t('variant.editTitle', { channel: t(`channels.${channel}`), language: languageName(cell.language, i18n.language) })
        : t('variant.newTitle', { channel: t(`channels.${channel}`) })}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
        {canWrite && withMeta ? <Notice tone="info">{t('variant.newRevision')}</Notice> : null}
        {cell?.current.approvalState === 'rejected' && cell.current.rejectionReason ? (
          <Notice tone="warning">
            {t('variant.rejectedBecause', { reason: cell.current.rejectionReason })}
          </Notice>
        ) : null}
        {cell ? null : (
          <FormField label={t('variant.language')}>
            <Select onChange={(event) => setLanguage(event.target.value)} value={language}>
              {free.map((tag) => <option key={tag} value={tag}>{languageName(tag, i18n.language)}</option>)}
            </Select>
          </FormField>
        )}
        {channel === 'email' ? (
          // The email's wording is written where every email is: subject and body in the one composer.
          <EmailComposer
            body={{ error: body.length > limit ? t('variant.tooLong', { max: limit }) : undefined,
              help: fieldsHelp, label: t('variant.body'), normalize: normalizeOutreachTokens,
              onChange: canWrite ? setBody : undefined, value: body }}
            fields={[{ key: 'subject', label: t('variant.subject'), value: subject, required: true,
              maxLength: OUTREACH_LIMITS.subjectCharacters, onChange: canWrite ? setSubject : undefined }]}
            testId="outreach-variant-composer"
          />
        ) : (
          <FormField error={body.length > limit ? t('variant.tooLong', { max: limit }) : undefined}
            help={canWrite ? fieldsHelp : undefined} label={t('variant.body')} required={canWrite}>
            <Textarea autoFocus onChange={(event) => setBody(event.target.value)} rows={5}
              readOnly={!canWrite} value={body} />
          </FormField>
        )}
        {channel === 'sms' ? <SmsSegmentEstimate body={body} /> : null}
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
