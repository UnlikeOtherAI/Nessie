import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CONTACT_FORM_LIMITS,
  renderContactFormPreviewDocument,
  type CommsContactList,
  type ContactForm,
  type ContactFormField,
  type ContactFormUpdate,
  type NewsletterSender,
  type NewsletterSignupProperty,
} from '@nessie/schemas'

import { useUpdateContactForm } from '../../../../facades/comms-contact-forms/hooks'
import { useNewsletterSettings } from '../../../../facades/comms-newsletter/hooks'
import { PublicFormSetupLayout } from '../public-forms/PublicFormGroups'
import { usePublicFormAutosave, type PublicFormFieldsUpdater } from '../public-forms/public-form-autosave'
import { publicFormOrigins } from '../public-forms/public-form-model'
import { ContactFieldsEditor } from './ContactFieldsEditor'
import { useContactFormRefusal } from './contact-form-errors'
import { contactDefaultWords, publicContactView } from './contact-form-model'

/** What the contact form asks and how it looks, beside its live preview. */
export const ContactFormSetup = ({ form, lists, properties, senders }: {
  form: ContactForm
  lists: readonly CommsContactList[]
  properties: readonly NewsletterSignupProperty[]
  senders: readonly NewsletterSender[]
}) => {
  const { t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const update = useUpdateContactForm()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const words = contactDefaultWords(form.language)
  const [fieldsError, setFieldsError] = useState('')
  const autosave = usePublicFormAutosave<ContactForm, ContactFormField, ContactFormUpdate>({
    fields: form.fields,
    onFieldsError: (failure) => setFieldsError(refusal(failure, t('errors.notSaved'))),
    send: (patch, hasQueuedFollowUp) => update.mutateAsync({ hasQueuedFollowUp, id: form.id, patch }),
  })
  const save = (patch: ContactFormUpdate) => autosave.save(patch)
  const mutateFields = (updater: PublicFormFieldsUpdater<ContactFormField>) => {
    setFieldsError('')
    autosave.mutateFields(updater)?.catch(() => undefined)
  }
  const html = useMemo(
    () => renderContactFormPreviewDocument(
      publicContactView({ ...form, fields: autosave.fields }, provider),
      publicFormOrigins(),
    ),
    [autosave.fields, form, provider],
  )

  return (
    <PublicFormSetupLayout
      defaults={{ button: words.button, successPlaceholder: words.thanks, title: words.title }}
      fieldsEditor={(
        <ContactFieldsEditor fields={autosave.fields} language={form.language}
          onMutate={mutateFields} properties={properties} />
      )}
      fieldsError={fieldsError}
      form={form}
      formatError={refusal}
      limits={{
        button: CONTACT_FORM_LIMITS.buttonCharacters,
        description: CONTACT_FORM_LIMITS.descriptionCharacters,
        success: CONTACT_FORM_LIMITS.successCharacters,
        title: CONTACT_FORM_LIMITS.titleCharacters,
      }}
      lists={lists.filter((list) => list.consentRequired)}
      onSaveChannel={(channel) => save({ channel })}
      onSaveCommon={(patch) => save(patch)}
      onSaveSender={(notifyConnectionId) => save({ notifyConnectionId })}
      pending={autosave.saving}
      previewHtml={html}
      senderConnectionId={form.notify?.connectionId ?? null}
      senders={senders}
      words={{
        after: {
          help: t('setup.after.help'), page: t('setup.after.page'), redirect: t('setup.after.redirect'),
          title: t('setup.after.title'), where: t('setup.after.where'),
        },
        channel: { help: t('setup.channel.help'), title: t('setup.channel.title') },
        fields: { help: t('setup.fields.help'), row: t('setup.fields.row'), title: t('setup.fields.title') },
        language: { help: t('setup.language.help'), title: t('setup.language.title') },
        list: {
          help: t('setup.list.help'), none: t('setup.list.none'),
          option: (row) => t('setup.list.option', { count: row.count, name: row.name }), title: t('setup.list.title'),
        },
        notSaved: t('errors.notSaved'),
        preview: { frame: t('preview.frame'), note: t('preview.note'), title: t('preview.title') },
        sender: {
          choose: t('setup.notify.choose'), help: t('setup.notify.help'), none: t('setup.notify.none'),
          title: t('setup.notify.title'),
        },
        where: { help: t('setup.where.help'), title: t('setup.where.title') },
        words: {
          button: t('setup.words.button'), description: t('setup.words.description'),
          descriptionHelp: t('setup.words.descriptionHelp'), form: t('setup.words.form'),
          heading: t('setup.words.heading'), help: t('setup.words.help'),
          success: t('setup.words.success'), successHelp: t('setup.words.successHelp'), title: t('setup.words.title'),
        },
      }}
    />
  )
}
