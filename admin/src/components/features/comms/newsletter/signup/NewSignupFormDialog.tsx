import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_SIGNUP_LIMITS, type CommsContactList, type UiLanguage } from '@nessie/schemas'

import { useCreateSignupForm } from '../../../../../facades/comms-newsletter/signup-hooks'
import { LANGUAGES } from '../../../../../i18n/languages'
import { Dialog } from '../../../../shared/Dialog'
import { FormActions, FormError } from '../../../../shared/FormActions'
import { Input, Select } from '../../../../shared/FormControls'
import { FormField } from '../../../../shared/FormField'
import { useNewsletterRefusal } from '../newsletter-errors'
import { useSendLanguage } from '../useSendLanguage'

const NEW_LIST = '__new__'

/**
 * New signup form: a name for the team, the list people join, and the
 * language the form speaks. Unless the team picks a list it has, the form
 * gets a list of its own, named after it, so the form is that list's one
 * source of contacts.
 * Everything else — the fields, the words, the look — is changed on the
 * form's own page, where it can be seen.
 */
export const NewSignupFormDialog = ({ initialListId, lists, onClose, onCreated }: {
  initialListId?: string | null
  lists: readonly CommsContactList[]
  onClose: () => void
  onCreated: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { t: commonT } = useTranslation('common')
  const refusal = useNewsletterRefusal()
  const create = useCreateSignupForm()
  const [name, setName] = useState('')
  const [chosenList, setChosenList] = useState<string | null>(initialListId ?? null)
  const [language, setLanguage] = useState<UiLanguage>(useSendLanguage())
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const formId = useId()
  // Nothing chosen means a list of the form's own; a chosen list that is gone falls back to the same.
  const listId = chosenList !== null && lists.some((list) => list.id === chosenList) ? chosenList : NEW_LIST
  const pending = create.isPending
  const ready = Boolean(name.trim())

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!ready) return
    setError('')
    create.mutateAsync({ language, listId: listId === NEW_LIST ? null : listId, name: name.trim() })
      .then((form) => onCreated(form.id))
      .catch((failure: unknown) => setError(refusal(failure, t('forms.new.failed'))))
  }

  return (
    <Dialog
      description={t('forms.new.lead')}
      dismissDisabled={pending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={pending} form={formId} type="submit">
            {t('forms.new.create')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      title={t('forms.new.title')}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
        <FormField error={attempted && !ready ? commonT('required') : undefined}
          help={t('forms.new.nameHelp')} label={t('forms.new.name')} required>
          <Input autoFocus maxLength={NEWSLETTER_SIGNUP_LIMITS.formNameCharacters}
            onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <FormField help={t('forms.new.listHelp')} label={t('forms.new.list')} required>
          <Select onChange={(event) => setChosenList(event.target.value)} value={listId}>
            <option value={NEW_LIST}>{name.trim() ? t('forms.new.ownList', { name: name.trim() }) : t('forms.new.ownListUnnamed')}</option>
            {lists.map((list) => (
              <option key={list.id} value={list.id}>{t('new.listOption', { count: list.count, name: list.name })}</option>
            ))}
          </Select>
        </FormField>
        <FormField help={t('forms.new.languageHelp')} label={t('forms.new.language')}>
          <Select onChange={(event) => setLanguage(event.target.value as UiLanguage)} value={language}>
            {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.nativeName}</option>)}
          </Select>
        </FormField>
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}
