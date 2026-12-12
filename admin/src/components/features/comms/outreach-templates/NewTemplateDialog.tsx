import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { OUTREACH_LIMITS, OUTREACH_PURPOSES, type OutreachPurpose } from '@nessie/schemas'

import { useCreateOutreachTemplate } from '../../../../facades/comms-outreach-templates/hooks'
import { Input, Select } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { CLIENT_LANGUAGE_CHOICES, languageName } from '../LanguagePicker'
import { useTemplateRefusal } from './template-errors'

const startingLanguage = (uiLanguage: string): string =>
  CLIENT_LANGUAGE_CHOICES.find((tag) => tag.toLowerCase() === uiLanguage.toLowerCase())
  ?? CLIENT_LANGUAGE_CHOICES.find((tag) => tag === uiLanguage.split('-')[0]) ?? 'en'

/** New outreach template: name, purpose, and starting language. */
export const NewTemplateDialog = ({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const { t: commonT } = useTranslation('common')
  const refusal = useTemplateRefusal()
  const create = useCreateOutreachTemplate()
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState<OutreachPurpose>('service')
  const [language, setLanguage] = useState(() => startingLanguage(i18n.language))
  const [attempted, setAttempted] = useState(false)
  const [error, setError] = useState('')
  const ready = Boolean(name.trim())

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!ready) return
    setError('')
    create.mutateAsync({ defaultLanguage: language, name: name.trim(), purpose })
      .then((template) => onCreated(template.id))
      .catch((failure: unknown) => setError(refusal(failure, t('new.failed'))))
  }

  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('new.lead')}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={create.isPending}
      submitLabel={t('new.create')}
      title={t('new.title')}
    >
      <FormField error={attempted && !ready ? commonT('required') : undefined} help={t('new.nameHelp')}
        label={t('new.name')} required>
        <Input autoFocus maxLength={OUTREACH_LIMITS.nameCharacters} onChange={(event) => setName(event.target.value)}
          value={name} />
      </FormField>
      <FormField help={t(`new.purposeHelp.${purpose}`)} label={t('new.purpose')}>
        <Select onChange={(event) => setPurpose(event.target.value as OutreachPurpose)} value={purpose}>
          {OUTREACH_PURPOSES.map((value) => <option key={value} value={value}>{t(`purpose.${value}`)}</option>)}
        </Select>
      </FormField>
      <FormField help={t('new.languageHelp')} label={t('new.language')}>
        <Select onChange={(event) => setLanguage(event.target.value)} value={language}>
          {CLIENT_LANGUAGE_CHOICES.map((tag) => (
            <option key={tag} value={tag}>{languageName(tag, i18n.language)}</option>
          ))}
        </Select>
      </FormField>
    </FormDialog>
  )
}
