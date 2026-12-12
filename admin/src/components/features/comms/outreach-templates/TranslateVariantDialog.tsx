import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { MessageTemplate } from '@nessie/schemas'

import { useTranslateOutreachVariant } from '../../../../facades/comms-outreach-templates/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { CLIENT_LANGUAGE_CHOICES, languageName } from '../LanguagePicker'
import { useTemplateRefusal } from './template-errors'
import { missingLanguages, variantCells, type VariantCell } from './template-model'

/**
 * Translate variant: the wording in the template's own language, made into a
 * language the channel has not got yet, by the team's translation. The merge
 * fields come back as they went; the new wording is a draft to read before it
 * is used — for WhatsApp, before it is submitted.
 */
export const TranslateVariantDialog = ({ cell, onClose, template }: {
  cell: VariantCell
  onClose: () => void
  template: MessageTemplate
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const translate = useTranslateOutreachVariant()
  const formId = useId()
  const free = missingLanguages(variantCells(template), cell.channel, CLIENT_LANGUAGE_CHOICES)
  const [language, setLanguage] = useState(free[0] ?? '')
  const [error, setError] = useState('')
  const from = languageName(cell.language, i18n.language)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!language) return
    setError('')
    translate.mutateAsync({ channel: cell.channel, id: template.id, language })
      .then(onClose)
      .catch((failure: unknown) => setError(refusal(failure, t('translate.failed'))))
  }

  return (
    <Dialog
      description={t('translate.lead', { channel: t(`channels.${cell.channel}`), language: from })}
      dismissDisabled={translate.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={translate.isPending} onClick={onClose}
            type="button">{t('actions.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={translate.isPending || !language}
            form={formId} type="submit">
            {translate.isPending ? t('translate.working') : t('translate.go')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      title={t('translate.title', { language: from })}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
        <FormField label={t('translate.into')}>
          <Select onChange={(event) => setLanguage(event.target.value)} value={language}>
            {free.map((tag) => <option key={tag} value={tag}>{languageName(tag, i18n.language)}</option>)}
          </Select>
        </FormField>
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
