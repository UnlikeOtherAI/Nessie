import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { OUTREACH_LIMITS, OUTREACH_PURPOSES, type OutreachPurpose } from '@nessie/schemas'

import { useCreateOutreachTemplate } from '../../../../facades/comms-outreach-templates/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { CLIENT_LANGUAGE_CHOICES, languageName } from '../LanguagePicker'
import { useTemplateRefusal } from './template-errors'

/** The reader's own language when clients may be written to in it, else English. */
const startingLanguage = (uiLanguage: string): string =>
  CLIENT_LANGUAGE_CHOICES.find((tag) => tag.toLowerCase() === uiLanguage.toLowerCase())
  ?? CLIENT_LANGUAGE_CHOICES.find((tag) => tag === uiLanguage.split('-')[0]) ?? 'en'

/**
 * New template: a name the team knows it by, what it is for, and the
 * language it is first written in. The words themselves are written on the
 * template's page, a channel and a language at a time.
 */
export const NewTemplateDialog = ({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) => {
  const { i18n, t } = useTranslation('outreachTemplates')
  const { t: commonT } = useTranslation('common')
  const refusal = useTemplateRefusal()
  const create = useCreateOutreachTemplate()
  const formId = useId()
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
    <Dialog
      description={t('new.lead')}
      dismissDisabled={create.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={create.isPending} onClick={onClose}
            type="button">{t('actions.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={create.isPending} form={formId} type="submit">
            {t('new.create')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      title={t('new.title')}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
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
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
