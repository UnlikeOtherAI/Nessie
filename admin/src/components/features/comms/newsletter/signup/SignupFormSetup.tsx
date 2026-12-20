import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  NEWSLETTER_SIGNUP_LIMITS,
  renderNewsletterSignupPreviewDocument,
  type CommsContactList,
  type NewsletterSender,
  type NewsletterSignupField,
  type NewsletterSignupForm,
  type NewsletterSignupFormUpdate,
  type NewsletterSignupProperty,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { useUpdateSignupForm } from '../../../../../facades/comms-newsletter/signup-hooks'
import { PublicFormSetupLayout } from '../../public-forms/PublicFormGroups'
import { usePublicFormAutosave, type PublicFormFieldsUpdater } from '../../public-forms/public-form-autosave'
import { publicFormOrigins } from '../../public-forms/public-form-model'
import { useNewsletterRefusal } from '../newsletter-errors'
import { EMAIL_ADDRESSES_PATH } from '../newsletter-model'
import { SignupFieldsEditor } from './SignupFieldsEditor'
import { publicFormView, signupDefaultWords } from './signup-model'

/** What the signup form asks and how it looks, beside its live preview. */
export const SignupFormSetup = ({ form, lists, properties, senders }: {
  form: NewsletterSignupForm
  lists: readonly CommsContactList[]
  properties: readonly NewsletterSignupProperty[]
  senders: readonly NewsletterSender[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateSignupForm()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const words = signupDefaultWords(form.language)
  const [fieldsError, setFieldsError] = useState('')
  const autosave = usePublicFormAutosave<NewsletterSignupForm, NewsletterSignupField, NewsletterSignupFormUpdate>({
    fields: form.fields,
    onFieldsError: (failure) => setFieldsError(refusal(failure, t('errors.notSaved'))),
    send: (patch, hasQueuedFollowUp) => update.mutateAsync({ hasQueuedFollowUp, id: form.id, patch }),
  })
  const save = (patch: NewsletterSignupFormUpdate) => autosave.save(patch)
  const mutateFields = (updater: PublicFormFieldsUpdater<NewsletterSignupField>) => {
    setFieldsError('')
    autosave.mutateFields(updater)?.catch(() => undefined)
  }
  const html = useMemo(
    () => renderNewsletterSignupPreviewDocument(
      publicFormView({ ...form, fields: autosave.fields }, provider),
      publicFormOrigins(),
    ),
    [autosave.fields, form, provider],
  )

  return (
    <PublicFormSetupLayout
      afterFooter={form.blocked === null ? null : (
        <p className="text-xs text-[color:var(--tx3)]">
          {t(`forms.blocked.${form.blocked}`)}{' '}
          {form.blocked === 'noSender' ? (
            <Link className="text-[color:var(--lnk)] hover:underline" to={EMAIL_ADDRESSES_PATH}>
              {t('forms.setup.sender.connect')}
            </Link>
          ) : null}
        </p>
      )}
      defaults={{ button: words.button, successPlaceholder: words.almostFinished, title: words.title }}
      fieldsEditor={(
        <SignupFieldsEditor fields={autosave.fields} onMutate={mutateFields}
          properties={properties} />
      )}
      fieldsError={fieldsError}
      form={form}
      formatError={refusal}
      limits={{
        button: NEWSLETTER_SIGNUP_LIMITS.buttonCharacters,
        description: NEWSLETTER_SIGNUP_LIMITS.descriptionCharacters,
        success: NEWSLETTER_SIGNUP_LIMITS.messageCharacters,
        title: NEWSLETTER_SIGNUP_LIMITS.titleCharacters,
      }}
      lists={lists}
      onSaveChannel={(channel) => save({ channel })}
      onSaveCommon={(patch) => save(patch)}
      onSaveSender={(senderConnectionId) => save({ senderConnectionId })}
      pending={autosave.saving}
      previewHtml={html}
      senderConnectionId={form.sender?.connectionId ?? null}
      senders={senders}
      words={{
        after: {
          help: t('forms.setup.after.help'), page: t('forms.setup.after.page'), redirect: t('forms.setup.after.redirect'),
          title: t('forms.setup.after.title'), where: t('forms.setup.after.where'),
        },
        channel: { help: t('forms.setup.channel.help'), title: t('forms.setup.channel.title') },
        fields: { help: t('forms.setup.fields.help'), row: t('forms.setup.fields.row'), title: t('forms.setup.fields.title') },
        language: { help: t('forms.setup.language.help'), title: t('forms.setup.language.title') },
        list: {
          help: t('forms.setup.list.help'), none: t('forms.setup.list.none'),
          option: (row) => t('new.listOption', { count: row.count, name: row.name }), title: t('forms.setup.list.title'),
        },
        notSaved: t('errors.notSaved'),
        preview: { frame: t('forms.preview.frame'), note: t('forms.preview.note'), title: t('forms.preview.title') },
        sender: {
          choose: t('forms.setup.sender.choose'), help: t('forms.setup.sender.help'), none: t('forms.setup.sender.none'),
          title: t('forms.setup.sender.title'),
        },
        where: { help: t('forms.setup.where.help'), title: t('forms.setup.where.title') },
        words: {
          button: t('forms.setup.words.button'), description: t('forms.setup.words.description'),
          descriptionHelp: t('forms.setup.words.descriptionHelp'), form: t('forms.setup.words.form'),
          heading: t('forms.setup.words.heading'), help: t('forms.setup.words.help'),
          success: t('forms.setup.words.success'), successHelp: t('forms.setup.words.successHelp'),
          title: t('forms.setup.words.title'),
        },
      }}
    />
  )
}
