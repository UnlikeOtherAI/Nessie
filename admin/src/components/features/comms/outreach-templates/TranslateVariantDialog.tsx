import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { MessageTemplate } from '@nessie/schemas'

import { useTranslateOutreachVariant } from '../../../../facades/comms-outreach-templates/hooks'
import { Select } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { CLIENT_LANGUAGE_CHOICES, languageName } from '../LanguagePicker'
import { useTemplateRefusal } from './template-errors'
import { missingLanguages, variantCells, type VariantCell } from './template-model'

/** Translate a template variant into a missing language for the same channel. */
export const TranslateVariantDialog = ({ cell, onClose, template }: {
  cell: VariantCell
  onClose: () => void
  template: MessageTemplate
}) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const refusal = useTemplateRefusal()
  const translate = useTranslateOutreachVariant()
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
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('translate.lead', { channel: t(`channels.${cell.channel}`), language: from })}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={translate.isPending}
      pendingLabel={t('translate.working')}
      submitDisabled={!language}
      submitLabel={t('translate.go')}
      title={t('translate.title', { language: from })}
    >
      <FormField label={t('translate.into')}>
        <Select onChange={(event) => setLanguage(event.target.value)} value={language}>
          {free.map((tag) => <option key={tag} value={tag}>{languageName(tag, i18n.language)}</option>)}
        </Select>
      </FormField>
    </FormDialog>
  )
}
