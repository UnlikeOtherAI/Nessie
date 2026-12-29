import { useTranslation } from 'react-i18next'
import { CONTACT_FORM_LIMITS, type ContactForm } from '@nessie/schemas'

import { useCreateContactForm, useDeleteContactForm } from '../../../../facades/comms-contact-forms/hooks'
import type { ContactListsRead } from '../contacts/ContactListField'
import { NewPublicFormDialog, PublicFormConfirmDialog } from '../public-forms/PublicFormDialogs'
import { useContactFormRefusal } from './contact-form-errors'

/** New contact form: name, consent-required list, and language. */
export const NewContactFormDialog = ({ lists, onClose, onCreated }: {
  lists: ContactListsRead
  onClose: () => void
  onCreated: (id: string) => void
}) => {
  const { t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const create = useCreateContactForm()
  return (
    <NewPublicFormDialog
      createMutation={create}
      formatError={refusal}
      consentRequired
      lists={lists}
      maxNameLength={CONTACT_FORM_LIMITS.formNameCharacters}
      onClose={onClose}
      onCreated={onCreated}
      words={{
        cancel: t('actions.cancel'),
        create: t('new.create'),
        failed: t('new.failed'),
        language: t('new.language'),
        languageHelp: t('new.languageHelp'),
        lead: t('new.lead'),
        list: t('new.list'),
        listHelp: t('new.listHelp'),
        listOption: (list) => t('setup.list.option', { count: list.count, name: list.name }),
        name: t('new.name'),
        nameHelp: t('new.nameHelp'),
        ownList: (name) => t('new.ownList', { name }),
        ownListUnnamed: t('new.ownListUnnamed'),
        title: t('new.title'),
      }}
    />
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
  return (
    <PublicFormConfirmDialog
      body={t('delete.body')}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      errorFallback={t('delete.failed')}
      formatError={refusal}
      mutation={remove}
      onClose={onClose}
      onSuccess={onDeleted}
      open={form !== null}
      title={t('delete.title', { name: form?.name ?? '' })}
      variables={form?.id ?? null}
    />
  )
}
