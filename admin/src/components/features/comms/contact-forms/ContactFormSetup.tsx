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
  type UiLanguage,
} from '@nessie/schemas'

import { useUpdateContactForm } from '../../../../facades/comms-contact-forms/hooks'
import { useNewsletterSettings } from '../../../../facades/comms-newsletter/hooks'
import { LANGUAGES } from '../../../../i18n/languages'
import { Switch } from '../../../primitives/Switch'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../shared/SettingsRows'
import { useContactFormRefusal } from './contact-form-errors'
import { EMAIL_ADDRESSES_PATH } from '../newsletter/newsletter-model'
import { SavedSelect, SavedTextField } from '../newsletter/SavedFields'
import { signupOrigins } from '../newsletter/signup/signup-model'
import { PublicFormAfterGroup, PublicFormLookGroup, PublicFormProtectionGroup } from '../public-forms/PublicFormGroups'
import { PublicFormPreview } from '../public-forms/PublicFormPreview'
import { ContactFieldsEditor } from './ContactFieldsEditor'
import { contactDefaultWords, publicContactView } from './contact-form-model'

const NONE = ''

const senderLabel = (sender: NewsletterSender): string =>
  (sender.label && sender.label !== sender.address ? `${sender.label} ‹${sender.address}›` : sender.address)

/** A switch that saves when pressed and says a refusal beside itself. */
const SavedSwitch = ({ checked, disabled, label, onSave }: {
  checked: boolean; disabled: boolean; label: string; onSave: (checked: boolean) => Promise<unknown>
}) => {
  const { t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const [error, setError] = useState('')
  return (
    <div className="grid justify-items-end gap-1">
      <Switch checked={checked} disabled={disabled} label={label}
        onChange={(next) => { setError(''); onSave(next).catch((failure: unknown) => setError(refusal(failure, t('errors.notSaved')))) }} />
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}

/**
 * What the contact form asks and how it looks, beside the form itself. Every
 * row writes its own change as it is made; the preview redraws with each.
 * The first group says where messages go: the list people join, which only
 * a contact form's own consent-required lists can be, and the mailbox told
 * of each message.
 */
export const ContactFormSetup = ({ form, lists, properties, senders, teamName }: {
  form: ContactForm
  lists: readonly CommsContactList[]
  properties: readonly NewsletterSignupProperty[]
  senders: readonly NewsletterSender[]
  teamName: string
}) => {
  const { t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const update = useUpdateContactForm()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const words = contactDefaultWords(form.language)
  const [fieldsError, setFieldsError] = useState('')
  const save = (patch: ContactFormUpdate) => update.mutateAsync({ id: form.id, patch })
  const saveFields = (fields: ContactFormField[]) => {
    setFieldsError('')
    save({ fields }).catch((failure: unknown) => setFieldsError(refusal(failure, t('errors.notSaved'))))
  }
  const consented = lists.filter((list) => list.consentRequired)
  const list = consented.find((row) => row.id === form.listId) ?? null
  const html = useMemo(
    () => renderContactFormPreviewDocument(publicContactView(form, teamName, provider), signupOrigins()),
    [form, provider, teamName],
  )

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,2fr)] xl:grid-cols-[minmax(0,3fr)_minmax(360px,2fr)]">
      <div className="grid gap-6">
        <SettingsGroup description={t('setup.where.help')} title={t('setup.where.title')}>
          <SettingsRow description={t('setup.list.help')} title={t('setup.list.title')}>
            <SavedSelect label={t('setup.list.title')} onSave={(value) => save({ listId: value })} size="compact"
              value={list ? form.listId ?? NONE : NONE}>
              {list ? null : <option value={NONE}>{t('setup.list.none')}</option>}
              {consented.map((row) => <option key={row.id} value={row.id}>{t('setup.list.option', { count: row.count, name: row.name })}</option>)}
            </SavedSelect>
          </SettingsRow>
          {senders.length === 0 ? (
            <SettingsLinkRow description={t('setup.notify.none')} title={t('setup.notify.title')} to={EMAIL_ADDRESSES_PATH} />
          ) : (
            <SettingsRow description={t('setup.notify.help')} title={t('setup.notify.title')}>
              <SavedSelect label={t('setup.notify.title')} size="compact" value={form.notify?.connectionId ?? NONE}
                onSave={(value) => save({ notifyConnectionId: value || null })}>
                <option value={NONE}>{t('setup.notify.choose')}</option>
                {senders.map((sender) => (
                  <option key={sender.connectionId} value={sender.connectionId}>{senderLabel(sender)}</option>
                ))}
              </SavedSelect>
            </SettingsRow>
          )}
          <SettingsRow description={t('setup.channel.help')} title={t('setup.channel.title')}>
            <SavedSwitch checked={form.channel} disabled={update.isPending} label={t('setup.channel.title')}
              onSave={(channel) => save({ channel })} />
          </SettingsRow>
          <SettingsRow description={t('setup.language.help')} title={t('setup.language.title')}>
            <SavedSelect label={t('setup.language.title')} onSave={(value) => save({ language: value as UiLanguage })}
              size="compact" value={form.language}>
              {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.nativeName}</option>)}
            </SavedSelect>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={t('setup.words.help')} title={t('setup.words.title')}>
          <SettingsRow layout="stacked" title={t('setup.words.form')}>
            <div className="grid w-full gap-3">
              <SavedTextField label={t('setup.words.heading')} maxLength={CONTACT_FORM_LIMITS.titleCharacters}
                onSave={(text) => save({ title: text || words.title })} required value={form.title} />
              <SavedTextField help={t('setup.words.descriptionHelp')} label={t('setup.words.description')}
                maxLength={CONTACT_FORM_LIMITS.descriptionCharacters} onSave={(text) => save({ description: text })}
                value={form.description} />
              <SavedTextField label={t('setup.words.button')} maxLength={CONTACT_FORM_LIMITS.buttonCharacters}
                onSave={(text) => save({ buttonLabel: text || words.button })} placeholder={words.button} required
                value={form.buttonLabel} />
              <SavedTextField help={t('setup.words.successHelp')} label={t('setup.words.success')}
                maxLength={CONTACT_FORM_LIMITS.successCharacters} onSave={(text) => save({ successMessage: text })}
                placeholder={words.thanks} value={form.successMessage} />
            </div>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={t('setup.fields.help')} title={t('setup.fields.title')}>
          <SettingsRow layout="stacked" title={t('setup.fields.row')}>
            <div className="grid w-full gap-2">
              <ContactFieldsEditor disabled={update.isPending} fields={form.fields} language={form.language}
                onChange={saveFields} properties={properties} />
              {fieldsError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{fieldsError}</p> : null}
            </div>
          </SettingsRow>
        </SettingsGroup>

        <PublicFormLookGroup onSave={(style) => save({ style })} style={form.style} />
        <PublicFormProtectionGroup challenge={form.challenge} disabled={update.isPending}
          onSave={(challenge) => save({ challenge })} />
        <PublicFormAfterGroup
          onSave={(redirectUrl) => save({ redirectUrl })}
          redirectUrl={form.redirectUrl}
          words={{
            help: t('setup.after.help'), page: t('setup.after.page'), redirect: t('setup.after.redirect'),
            title: t('setup.after.title'), where: t('setup.after.where'),
          }}
        />
      </div>
      <div className="lg:sticky lg:top-4 lg:self-start">
        <PublicFormPreview frameTitle={t('preview.frame')} html={html} note={t('preview.note')} title={t('preview.title')} />
      </div>
    </div>
  )
}
