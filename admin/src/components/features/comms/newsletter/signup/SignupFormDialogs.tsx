import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_SIGNUP_LIMITS,
  type NewsletterSignup,
  type NewsletterSignupForm,
} from '@nessie/schemas'

import {
  useCreateSignupForm,
  useDeleteSignup,
  useDeleteSignupForm,
} from '../../../../../facades/comms-newsletter/signup-hooks'
import { NewPublicFormDialog, PublicFormConfirmDialog } from '../../public-forms/PublicFormDialogs'
import type { ContactListsRead } from '../../contacts/ContactListField'
import { useNewsletterRefusal } from '../newsletter-errors'

/** New signup form: name, list people join, and language. */
export const NewSignupFormDialog = ({ initialListId, lists, onClose, onCreated }: {
  initialListId?: string | null
  lists: ContactListsRead
  onClose: () => void
  onCreated: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const create = useCreateSignupForm()
  return (
    <NewPublicFormDialog
      createMutation={create}
      formatError={refusal}
      initialListId={initialListId ?? null}
      lists={lists}
      maxNameLength={NEWSLETTER_SIGNUP_LIMITS.formNameCharacters}
      onClose={onClose}
      onCreated={onCreated}
      words={{
        cancel: t('actions.cancel'),
        create: t('forms.new.create'),
        failed: t('forms.new.failed'),
        language: t('forms.new.language'),
        languageHelp: t('forms.new.languageHelp'),
        lead: t('forms.new.lead'),
        list: t('forms.new.list'),
        listHelp: t('forms.new.listHelp'),
        listOption: (list) => t('new.listOption', { count: list.count, name: list.name }),
        name: t('forms.new.name'),
        nameHelp: t('forms.new.nameHelp'),
        ownList: (name) => t('forms.new.ownList', { name }),
        ownListUnnamed: t('forms.new.ownListUnnamed'),
        title: t('forms.new.title'),
      }}
    />
  )
}

/** Delete a form: the snippet on the site and the shared link stop working; people already on the list stay. */
export const DeleteSignupFormDialog = ({ form, onClose, onDeleted }: {
  form: Pick<NewsletterSignupForm, 'id' | 'name'> | null
  onClose: () => void
  onDeleted: () => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const remove = useDeleteSignupForm()
  return (
    <PublicFormConfirmDialog
      body={t('forms.delete.body')}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('actions.delete')}
      errorFallback={t('forms.delete.failed')}
      formatError={refusal}
      mutation={remove}
      onClose={onClose}
      onSuccess={onDeleted}
      open={form !== null}
      title={t('forms.delete.title', { name: form?.name ?? '' })}
      variables={form?.id ?? null}
    />
  )
}

/** Remove one signup: the row goes; a person already on the list stays on it. */
export const RemoveSignupDialog = ({ formId, onClose, signup }: {
  formId: string
  onClose: () => void
  signup: Pick<NewsletterSignup, 'email' | 'id' | 'state'> | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const remove = useDeleteSignup()
  return (
    <PublicFormConfirmDialog
      body={t(signup?.state === 'added' ? 'forms.remove.bodyAdded' : 'forms.remove.body')}
      cancelLabel={t('actions.cancel')}
      confirmLabel={t('forms.remove.confirm')}
      errorFallback={t('forms.remove.failed')}
      formatError={refusal}
      mutation={remove}
      onClose={onClose}
      onSuccess={onClose}
      open={signup !== null}
      title={t('forms.remove.title', { email: signup?.email ?? '' })}
      variables={signup ? { formId, signupId: signup.id } : null}
    />
  )
}
