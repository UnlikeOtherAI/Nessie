import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  NEWSLETTER_SIGNUP_FORM_STYLES,
  NEWSLETTER_SIGNUP_LIMITS,
  type CommsContactList,
  type NewsletterSender,
  type NewsletterSignupField,
  type NewsletterSignupForm,
  type NewsletterSignupFormStyle,
  type NewsletterSignupFormUpdate,
  type NewsletterSignupProperty,
  type UiLanguage,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { useUpdateSignupForm } from '../../../../../facades/comms-newsletter/signup-hooks'
import { LANGUAGES } from '../../../../../i18n/languages'
import { ChoiceGroup } from '../../../../shared/ChoiceGroup'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../../shared/SettingsRows'
import { Switch } from '../../../../primitives/Switch'
import { useNewsletterRefusal } from '../newsletter-errors'
import { EMAIL_ADDRESSES_PATH } from '../newsletter-model'
import { SavedSelect, SavedTextField } from '../SavedFields'
import { SignupFieldsEditor } from './SignupFieldsEditor'
import { SignupFormPreview } from './SignupFormPreview'
import { signupDefaultWords } from './signup-model'

const NONE = ''
type After = 'page' | 'redirect'

const senderLabel = (sender: NewsletterSender): string =>
  (sender.label && sender.label !== sender.address ? `${sender.label} ‹${sender.address}›` : sender.address)

/**
 * What the form asks and how it looks, beside the form itself. Every row
 * writes its own change as it is made and says a refusal beside itself; the
 * preview on the right redraws with each. The three things a form cannot
 * take signups without — a list, a mailbox for the confirmation email, an
 * email field — are the first rows.
 */
export const SignupFormSetup = ({ form, lists, properties, senders, teamName }: {
  form: NewsletterSignupForm
  lists: readonly CommsContactList[]
  properties: readonly NewsletterSignupProperty[]
  senders: readonly NewsletterSender[]
  teamName: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateSignupForm()
  const settings = useNewsletterSettings()
  const provider = settings.data?.challenge ?? null
  const [challengeError, setChallengeError] = useState('')
  const [channelError, setChannelError] = useState('')
  const words = signupDefaultWords(form.language)
  const [fieldsError, setFieldsError] = useState('')
  const [after, setAfter] = useState<After>(form.redirectUrl === null ? 'page' : 'redirect')
  const save = (patch: NewsletterSignupFormUpdate) => update.mutateAsync({ id: form.id, patch })
  const saveFields = (fields: NewsletterSignupField[]) => {
    setFieldsError('')
    save({ fields }).catch((failure: unknown) => setFieldsError(refusal(failure, t('errors.notSaved'))))
  }
  const list = lists.find((row) => row.id === form.listId) ?? null

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,2fr)] xl:grid-cols-[minmax(0,3fr)_minmax(360px,2fr)]">
      <div className="grid gap-6">
        <SettingsGroup description={t('forms.setup.where.help')} title={t('forms.setup.where.title')}>
          <SettingsRow description={t('forms.setup.list.help')} title={t('forms.setup.list.title')}>
            <SavedSelect label={t('forms.setup.list.title')} onSave={(value) => save({ listId: value })} size="compact"
              value={list ? form.listId ?? NONE : NONE}>
              {list ? null : <option value={NONE}>{t('forms.setup.list.none')}</option>}
              {lists.map((row) => (
                <option key={row.id} value={row.id}>{t('new.listOption', { count: row.count, name: row.name })}</option>
              ))}
            </SavedSelect>
          </SettingsRow>
          {senders.length === 0 ? (
            <SettingsLinkRow description={t('forms.setup.sender.none')} title={t('forms.setup.sender.title')}
              to={EMAIL_ADDRESSES_PATH} />
          ) : (
            <SettingsRow description={t('forms.setup.sender.help')} title={t('forms.setup.sender.title')}>
              <SavedSelect label={t('forms.setup.sender.title')}
                onSave={(value) => save({ senderConnectionId: value || null })} size="compact"
                value={form.sender?.connectionId ?? NONE}>
                <option value={NONE}>{t('forms.setup.sender.choose')}</option>
                {senders.map((sender) => (
                  <option key={sender.connectionId} value={sender.connectionId}>{senderLabel(sender)}</option>
                ))}
              </SavedSelect>
            </SettingsRow>
          )}
          <SettingsRow description={t('forms.setup.channel.help')} title={t('forms.setup.channel.title')}>
            <div className="grid justify-items-end gap-1">
              <Switch checked={form.channel} disabled={update.isPending} label={t('forms.setup.channel.title')}
                onChange={(checked) => {
                  setChannelError('')
                  save({ channel: checked }).catch((failure: unknown) =>
                    setChannelError(refusal(failure, t('errors.notSaved'))))
                }} />
              {channelError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{channelError}</p> : null}
            </div>
          </SettingsRow>
          <SettingsRow description={t('forms.setup.language.help')} title={t('forms.setup.language.title')}>
            <SavedSelect label={t('forms.setup.language.title')} onSave={(value) => save({ language: value as UiLanguage })}
              size="compact" value={form.language}>
              {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.nativeName}</option>)}
            </SavedSelect>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={t('forms.setup.words.help')} title={t('forms.setup.words.title')}>
          <SettingsRow layout="stacked" title={t('forms.setup.words.form')}>
            <div className="grid w-full gap-3">
              <SavedTextField label={t('forms.setup.words.heading')} maxLength={NEWSLETTER_SIGNUP_LIMITS.titleCharacters}
                onSave={(text) => save({ title: text || words.title })} required value={form.title} />
              <SavedTextField help={t('forms.setup.words.descriptionHelp')} label={t('forms.setup.words.description')}
                maxLength={NEWSLETTER_SIGNUP_LIMITS.descriptionCharacters}
                onSave={(text) => save({ description: text })}
                value={form.description} />
              <SavedTextField label={t('forms.setup.words.button')} maxLength={NEWSLETTER_SIGNUP_LIMITS.buttonCharacters}
                onSave={(text) => save({ buttonLabel: text || words.button })} placeholder={words.button} required
                value={form.buttonLabel} />
              <SavedTextField help={t('forms.setup.words.successHelp')} label={t('forms.setup.words.success')}
                maxLength={NEWSLETTER_SIGNUP_LIMITS.messageCharacters} onSave={(text) => save({ successMessage: text })}
                placeholder={words.almostFinished} value={form.successMessage} />
            </div>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={t('forms.setup.fields.help')} title={t('forms.setup.fields.title')}>
          <SettingsRow layout="stacked" title={t('forms.setup.fields.row')}>
            <div className="grid w-full gap-2">
              <SignupFieldsEditor disabled={update.isPending} fields={form.fields} onChange={saveFields}
                properties={properties} />
              {fieldsError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{fieldsError}</p> : null}
            </div>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={t('forms.setup.look.help')} title={t('forms.setup.look.title')}>
          <SettingsRow layout="stacked" title={t('forms.setup.look.style')}>
            <ChoiceGroup
              label={t('forms.setup.look.style')}
              labelHidden
              onChange={(style: NewsletterSignupFormStyle) => void save({ style }).catch(() => undefined)}
              options={NEWSLETTER_SIGNUP_FORM_STYLES.map((value) => ({
                description: t(`forms.setup.look.styles.${value}.help`), label: t(`forms.setup.look.styles.${value}.label`), value,
              }))}
              value={form.style}
              variant="card"
            />
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={t('forms.setup.protection.help')} title={t('forms.setup.protection.title')}>
          {provider ? (
            <SettingsRow description={t(`forms.setup.protection.challengeHelp.${provider.provider}`)}
              title={t('forms.setup.protection.challenge')}>
              <div className="grid justify-items-end gap-1">
                <Switch checked={form.challenge} disabled={update.isPending} label={t('forms.setup.protection.challenge')}
                  onChange={(checked) => {
                    setChallengeError('')
                    save({ challenge: checked }).catch((failure: unknown) =>
                      setChallengeError(refusal(failure, t('errors.notSaved'))))
                  }} />
                {challengeError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{challengeError}</p> : null}
              </div>
            </SettingsRow>
          ) : (
            <SettingsLinkRow description={t('forms.setup.protection.noProvider')} title={t('forms.setup.protection.challenge')}
              to="/comms/newsletter?tab=settings" />
          )}
        </SettingsGroup>

        <SettingsGroup description={t('forms.setup.after.help')} title={t('forms.setup.after.title')}>
          <SettingsRow layout="stacked" title={t('forms.setup.after.where')}>
            <div className="grid w-full gap-3">
              <ChoiceGroup
                label={t('forms.setup.after.where')}
                labelHidden
                onChange={(choice: After) => {
                  setAfter(choice)
                  if (choice === 'page' && form.redirectUrl !== null) void save({ redirectUrl: null }).catch(() => undefined)
                }}
                options={[
                  { label: t('forms.setup.after.page'), value: 'page' },
                  { label: t('forms.setup.after.redirect'), value: 'redirect' },
                ]}
                value={after}
              />
              {after === 'redirect' ? (
                <SavedTextField help={t('forms.setup.after.urlHelp')} label={t('forms.setup.after.url')}
                  maxLength={NEWSLETTER_SIGNUP_LIMITS.redirectUrlCharacters}
                  onSave={(text) => save({ redirectUrl: text || null })} placeholder="https://" value={form.redirectUrl ?? ''} />
              ) : null}
              {form.blocked === null ? null : (
                <p className="text-xs text-[color:var(--tx3)]">
                  {t(`forms.blocked.${form.blocked}`)}{' '}
                  {form.blocked === 'noSender' ? (
                    <Link className="text-[color:var(--lnk)] hover:underline" to={EMAIL_ADDRESSES_PATH}>
                      {t('forms.setup.sender.connect')}
                    </Link>
                  ) : null}
                </p>
              )}
            </div>
          </SettingsRow>
        </SettingsGroup>
      </div>
      <div className="lg:sticky lg:top-4 lg:self-start">
        <SignupFormPreview form={form} provider={provider} teamName={teamName} />
      </div>
    </div>
  )
}
