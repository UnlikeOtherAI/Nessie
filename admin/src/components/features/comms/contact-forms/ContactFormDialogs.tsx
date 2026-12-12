import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTACT_FORM_LIMITS, type CommsContactList, type ContactForm, type UiLanguage } from '@nessie/schemas'

import { useCreateContactForm, useDeleteContactForm } from '../../../../facades/comms-contact-forms/hooks'
import { LANGUAGES } from '../../../../i18n/languages'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { useSendLanguage } from '../newsletter/useSendLanguage'
import { useContactFormRefusal } from './contact-form-errors'

const OWN_LIST = '__own__'

/**
 * New contact form: a name for the team, where its messages' senders go, and
 * the language it speaks. Its list is one of its own, named after it, unless
 * the team picks another contact form's list; only those may be picked,
 * because writing in is not agreeing to marketing. The form starts with
 * email, name, phone, a message and the marketing tick box, and everything
 * else is changed on its own page.
 */
export const NewContactFormDialog = ({ lists, onClose, onCreated }: {
  lists: readonly CommsContactList[]
  onClose: () => void
  onCreated: (id: string) => void
}) => {
  const { t } = useTranslation('contactForms')
  const { t: commonT } = useTranslation('common')
  const refusal = useContactFormRefusal()
  const create = useCreateContactForm()
  const [name, setName] = useState('')
  const [listId, setListId] = useState(OWN_LIST)
  const [language, setLanguage] = useState<UiLanguage>(useSendLanguage())
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const formId = useId()
  const consented = lists.filter((list) => list.consentRequired)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!name.trim()) return
    setError('')
    create.mutateAsync({ language, listId: listId === OWN_LIST ? null : listId, name: name.trim() })
      .then((form) => onCreated(form.id))
      .catch((failure: unknown) => setError(refusal(failure, t('new.failed'))))
  }
  return (
    <Dialog
      description={t('new.lead')}
      dismissDisabled={create.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={create.isPending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={create.isPending} form={formId}
            type="submit">{t('new.create')}</button>
        </FormActions>
      )}
      onClose={onClose}
      open
      title={t('new.title')}
    >
      <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={submit}>
        <FormField error={attempted && !name.trim() ? commonT('required') : undefined}
          help={t('new.nameHelp')} label={t('new.name')} required>
          <Input autoFocus maxLength={CONTACT_FORM_LIMITS.formNameCharacters}
            onChange={(event) => setName(event.target.value)}
            value={name} />
        </FormField>
        <FormField help={t('new.listHelp')} label={t('new.list')} required>
          <Select onChange={(event) => setListId(event.target.value)} value={listId}>
            <option value={OWN_LIST}>{name.trim() ? t('new.ownList', { name: name.trim() }) : t('new.ownListUnnamed')}</option>
            {consented.map((list) => <option key={list.id} value={list.id}>{t('setup.list.option', { count: list.count, name: list.name })}</option>)}
          </Select>
        </FormField>
        <FormField help={t('new.languageHelp')} label={t('new.language')}>
          <Select onChange={(event) => setLanguage(event.target.value as UiLanguage)} value={language}>
            {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.nativeName}</option>)}
          </Select>
        </FormField>
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  )
}

/** Delete a form: the snippet and the link stop working; its messages go with it, and people on its list stay. */
export const DeleteContactFormDialog = ({ form, onClose, onDeleted }: {
  form: Pick<ContactForm, 'id' | 'name'> | null
  onClose: () => void
  onDeleted: () => void
}) => {
  const { t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const remove = useDeleteContactForm()
  const [error, setError] = useState('')
  return (
    <ConfirmDialog
      body={(
        <>
          <p>{t('delete.body')}</p>
          {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
        </>
      )}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      destructive
      onCancel={() => { setError(''); onClose() }}
      onConfirm={() => {
        if (!form) return
        setError('')
        remove.mutateAsync(form.id).then(onDeleted).catch((failure: unknown) => setError(refusal(failure, t('delete.failed'))))
      }}
      open={form !== null}
      pending={remove.isPending}
      title={t('delete.title', { name: form?.name ?? '' })}
    />
  )
}
