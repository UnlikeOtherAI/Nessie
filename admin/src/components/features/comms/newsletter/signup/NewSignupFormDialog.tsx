import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_SIGNUP_LIMITS, type CommsContactList, type UiLanguage } from '@nessie/schemas'

import { useCreateContactList } from '../../../../../facades/comms-contact-lists/hooks'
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
 * language the form speaks. The list may be one the team has or a new one
 * named here, because a form is usually the first thing that fills a list.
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
  const refusal = useNewsletterRefusal()
  const create = useCreateSignupForm()
  const createList = useCreateContactList()
  const [name, setName] = useState('')
  const [chosenList, setChosenList] = useState<string | null>(initialListId ?? null)
  const [newListName, setNewListName] = useState('')
  const [language, setLanguage] = useState<UiLanguage>(useSendLanguage())
  const [error, setError] = useState('')
  const formId = useId()
  // Nothing chosen yet means the first list, once the lists are in; a team with no list names a new one.
  const listId = chosenList === null
    ? lists[0]?.id ?? NEW_LIST
    : chosenList === NEW_LIST || lists.some((list) => list.id === chosenList) ? chosenList : NEW_LIST
  const pending = create.isPending || createList.isPending
  const ready = name.trim() && (listId !== NEW_LIST || newListName.trim())

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setError('')
    const list = listId === NEW_LIST
      ? createList.mutateAsync(newListName.trim()).then((created) => created.id)
      : Promise.resolve(listId)
    list
      .then((id) => create.mutateAsync({ language, listId: id, name: name.trim() }))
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
          <button className="admin-button admin-button-primary" disabled={!ready || pending} form={formId} type="submit">
            {t('forms.new.create')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      title={t('forms.new.title')}
    >
      <form className="grid gap-4 pt-3" id={formId} onSubmit={submit}>
        <FormField help={t('forms.new.nameHelp')} label={t('forms.new.name')} required>
          <Input autoFocus maxLength={NEWSLETTER_SIGNUP_LIMITS.formNameCharacters}
            onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <FormField help={t('forms.new.listHelp')} label={t('forms.new.list')} required>
          <Select onChange={(event) => setChosenList(event.target.value)} value={listId}>
            {lists.map((list) => (
              <option key={list.id} value={list.id}>{t('new.listOption', { count: list.count, name: list.name })}</option>
            ))}
            <option value={NEW_LIST}>{t('forms.new.newList')}</option>
          </Select>
        </FormField>
        {listId === NEW_LIST ? (
          <FormField label={t('forms.new.newListName')} required>
            <Input maxLength={120} onChange={(event) => setNewListName(event.target.value)} value={newListName} />
          </FormField>
        ) : null}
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
