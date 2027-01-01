import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_SIGNUP_FORM_STYLES,
  NEWSLETTER_SIGNUP_LIMITS,
  type CommsContactList,
  type NewsletterSender,
  type NewsletterSignupFormStyle,
  type UiLanguage,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../facades/comms-newsletter/hooks'
import { LANGUAGES } from '../../../../i18n/languages'
import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../shared/SettingsRows'
import { useNewsletterRefusal } from '../newsletter/newsletter-errors'
import { EMAIL_ADDRESSES_PATH } from '../newsletter/newsletter-model'
import { SavedSelect, SavedTextField } from '../newsletter/SavedFields'
import { PublicFormPreview } from './PublicFormPreview'
import { senderDisplayLabel } from './public-form-model'

const NONE = ''

const ICON_BUTTON_CLASS = 'inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] '
  + 'hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)] disabled:opacity-40'

/** A switch that saves when pressed and says a refusal beside itself. */
export const SavedSwitch = ({ checked, disabled, errorFallback, formatError, label, onSave }: {
  checked: boolean
  disabled: boolean
  errorFallback: string
  formatError: (error: unknown, fallback: string) => string
  label: string
  onSave: (checked: boolean) => Promise<unknown>
}) => {
  const [error, setError] = useState('')
  return (
    <div className="grid justify-items-end gap-1">
      <Switch
        checked={checked}
        disabled={disabled}
        label={label}
        onChange={(next) => {
          setError('')
          onSave(next).catch((failure: unknown) => setError(formatError(failure, errorFallback)))
        }}
      />
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}

/** Up, down, and remove buttons shared by contact-form and signup-form field editors. */
export const FieldOrderActions = ({
  canMoveDown,
  canMoveUp,
  canRemove,
  dangerRemove = false,
  disabled,
  labels,
  onMoveDown,
  onMoveUp,
  onRemove,
}: {
  canMoveDown: boolean
  canMoveUp: boolean
  canRemove: boolean
  dangerRemove?: boolean
  disabled: boolean
  labels: { moveDown: string; moveUp: string; remove: string }
  onMoveDown: () => void
  onMoveUp: () => void
  onRemove: () => void
}) => (
  <span className="flex items-center">
    <button aria-label={labels.moveUp} className={ICON_BUTTON_CLASS} disabled={disabled || !canMoveUp}
      onClick={onMoveUp} type="button">
      <Icon name="arrowUp" size="sm" />
    </button>
    <button aria-label={labels.moveDown} className={ICON_BUTTON_CLASS} disabled={disabled || !canMoveDown}
      onClick={onMoveDown} type="button">
      <Icon name="arrowDown" size="sm" />
    </button>
    <button aria-label={labels.remove}
      className={dangerRemove ? `${ICON_BUTTON_CLASS} hover:text-[color:var(--danger-text)]` : ICON_BUTTON_CLASS}
      disabled={disabled || !canRemove} onClick={onRemove} type="button">
      <Icon name="x" size="sm" />
    </button>
  </span>
)

export const PublicFormLookGroup = ({ onSave, style }: {
  onSave: (style: NewsletterSignupFormStyle) => Promise<unknown>
  style: NewsletterSignupFormStyle
}) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <SettingsGroup description={t('forms.setup.look.help')} title={t('forms.setup.look.title')}>
      <SettingsRow layout="stacked" title={t('forms.setup.look.style')}>
        <ChoiceGroup
          label={t('forms.setup.look.style')}
          labelHidden
          onChange={(value: NewsletterSignupFormStyle) => void onSave(value).catch(() => undefined)}
          options={NEWSLETTER_SIGNUP_FORM_STYLES.map((value) => ({
            description: t(`forms.setup.look.styles.${value}.help`), label: t(`forms.setup.look.styles.${value}.label`), value,
          }))}
          value={style}
          variant="card"
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

/** The team's managed challenge on this form; with no provider entered, a door to the settings that take one. */
export const PublicFormProtectionGroup = ({ challenge, disabled, onSave }: {
  challenge: boolean
  disabled: boolean
  onSave: (challenge: boolean) => Promise<unknown>
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const provider = useNewsletterSettings().data?.challenge ?? null
  return (
    <SettingsGroup description={t('forms.setup.protection.help')} title={t('forms.setup.protection.title')}>
      {provider ? (
        <SettingsRow description={t(`forms.setup.protection.challengeHelp.${provider.provider}`)}
          title={t('forms.setup.protection.challenge')}>
          <SavedSwitch
            checked={challenge}
            disabled={disabled}
            errorFallback={t('errors.notSaved')}
            formatError={refusal}
            label={t('forms.setup.protection.challenge')}
            onSave={onSave}
          />
        </SettingsRow>
      ) : (
        <SettingsLinkRow description={t('forms.setup.protection.noProvider')} title={t('forms.setup.protection.challenge')}
          to="/comms/newsletter?tab=settings" />
      )}
    </SettingsGroup>
  )
}

/** What the form records from the sender's address: roughly where it is, and the address itself. Each is off until turned on. */
export const PublicFormLocationGroup = ({ disabled, onSave, recordIpAddress, recordLocation }: {
  disabled: boolean
  onSave: (patch: { recordIpAddress?: boolean; recordLocation?: boolean }) => Promise<unknown>
  recordIpAddress: boolean
  recordLocation: boolean
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  return (
    <SettingsGroup description={t('forms.setup.location.help')} title={t('forms.setup.location.title')}>
      <SettingsRow description={t('forms.setup.location.recordHelp')} title={t('forms.setup.location.record')}>
        <SavedSwitch
          checked={recordLocation}
          disabled={disabled}
          errorFallback={t('errors.notSaved')}
          formatError={refusal}
          label={t('forms.setup.location.record')}
          onSave={(checked) => onSave({ recordLocation: checked })}
        />
      </SettingsRow>
      <SettingsRow description={t('forms.setup.location.ipAddressHelp')} title={t('forms.setup.location.ipAddress')}>
        <SavedSwitch
          checked={recordIpAddress}
          disabled={disabled}
          errorFallback={t('errors.notSaved')}
          formatError={refusal}
          label={t('forms.setup.location.ipAddress')}
          onSave={(checked) => onSave({ recordIpAddress: checked })}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

/** What the "where they land" group says: after a signup form's confirmation link, or after a contact form's send. */
export type PublicFormAfterWords = { help: string; page: string; redirect: string; title: string; where: string }

type After = 'page' | 'redirect'

/** Nessie's own page, or one on the team's site. */
export const PublicFormAfterGroup = ({ footer, onSave, redirectUrl, words }: {
  footer?: ReactNode
  onSave: (redirectUrl: string | null) => Promise<unknown>
  redirectUrl: string | null
  words: PublicFormAfterWords
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [after, setAfter] = useState<After>(redirectUrl === null ? 'page' : 'redirect')
  return (
    <SettingsGroup description={words.help} title={words.title}>
      <SettingsRow layout="stacked" title={words.where}>
        <div className="grid w-full gap-3">
          <ChoiceGroup
            label={words.where}
            labelHidden
            onChange={(choice: After) => {
              setAfter(choice)
              if (choice === 'page' && redirectUrl !== null) void onSave(null).catch(() => undefined)
            }}
            options={[{ label: words.page, value: 'page' }, { label: words.redirect, value: 'redirect' }]}
            value={after}
          />
          {after === 'redirect' ? (
            <SavedTextField help={t('forms.setup.after.urlHelp')} label={t('forms.setup.after.url')}
              maxLength={NEWSLETTER_SIGNUP_LIMITS.redirectUrlCharacters}
              onSave={(text) => onSave(text || null)} placeholder="https://" value={redirectUrl ?? ''} />
          ) : null}
          {footer}
        </div>
      </SettingsRow>
    </SettingsGroup>
  )
}

export type PublicFormSetupWords = {
  after: PublicFormAfterWords
  channel: { help: string; title: string }
  fields: { help: string; row: string; title: string }
  language: { help: string; title: string }
  list: { help: string; none: string; option: (row: CommsContactList) => string; title: string }
  notSaved: string
  preview: { frame: string; note: string; title: string }
  sender: { choose: string; help: string; none: string; title: string }
  where: { help: string; title: string }
  words: {
    button: string
    description: string
    descriptionHelp: string
    form: string
    heading: string
    help: string
    success: string
    successHelp: string
    title: string
  }
}

/** Shared two-column Setup layout (Where, Words, Fields, Look, Protection, Location, After + sticky Preview) for public forms. */
export const PublicFormSetupLayout = ({
  afterFooter,
  defaults,
  fieldsEditor,
  fieldsError,
  form,
  formatError,
  limits,
  lists,
  onSaveChannel,
  onSaveCommon,
  onSaveSender,
  pending,
  previewHtml,
  senderConnectionId,
  senders,
  words,
}: {
  afterFooter?: ReactNode
  defaults: { button: string; successPlaceholder: string; title: string }
  fieldsEditor: ReactNode
  fieldsError: string
  form: {
    buttonLabel: string
    challenge: boolean
    channel: boolean
    description: string
    language: UiLanguage
    listId: string | null
    recordIpAddress: boolean
    recordLocation: boolean
    redirectUrl: string | null
    style: NewsletterSignupFormStyle
    successMessage: string
    title: string
  }
  formatError: (error: unknown, fallback: string) => string
  limits: { button: number; description: number; success: number; title: number }
  lists: readonly CommsContactList[]
  onSaveChannel: (channel: boolean) => Promise<unknown>
  onSaveCommon: (patch: {
    buttonLabel?: string
    challenge?: boolean
    description?: string
    language?: UiLanguage
    listId?: string
    recordIpAddress?: boolean
    recordLocation?: boolean
    redirectUrl?: string | null
    style?: NewsletterSignupFormStyle
    successMessage?: string
    title?: string
  }) => Promise<unknown>
  onSaveSender: (connectionId: string | null) => Promise<unknown>
  pending: boolean
  previewHtml: string
  senderConnectionId: string | null
  senders: readonly NewsletterSender[]
  words: PublicFormSetupWords
}) => {
  const list = lists.find((row) => row.id === form.listId) ?? null
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,2fr)] xl:grid-cols-[minmax(0,3fr)_minmax(360px,2fr)]">
      <div className="grid gap-6">
        <SettingsGroup description={words.where.help} title={words.where.title}>
          <SettingsRow description={words.list.help} title={words.list.title}>
            <SavedSelect label={words.list.title} onSave={(value) => onSaveCommon({ listId: value })} size="compact"
              value={list ? form.listId ?? NONE : NONE}>
              {list ? null : <option value={NONE}>{words.list.none}</option>}
              {lists.map((row) => <option key={row.id} value={row.id}>{words.list.option(row)}</option>)}
            </SavedSelect>
          </SettingsRow>
          {senders.length === 0 ? (
            <SettingsLinkRow description={words.sender.none} title={words.sender.title} to={EMAIL_ADDRESSES_PATH} />
          ) : (
            <SettingsRow description={words.sender.help} title={words.sender.title}>
              <SavedSelect label={words.sender.title} onSave={(value) => onSaveSender(value || null)} size="compact"
                value={senderConnectionId ?? NONE}>
                <option value={NONE}>{words.sender.choose}</option>
                {senders.map((sender) => (
                  <option key={sender.connectionId} value={sender.connectionId}>{senderDisplayLabel(sender)}</option>
                ))}
              </SavedSelect>
            </SettingsRow>
          )}
          <SettingsRow description={words.channel.help} title={words.channel.title}>
            <SavedSwitch
              checked={form.channel}
              disabled={pending}
              errorFallback={words.notSaved}
              formatError={formatError}
              label={words.channel.title}
              onSave={onSaveChannel}
            />
          </SettingsRow>
          <SettingsRow description={words.language.help} title={words.language.title}>
            <SavedSelect
              label={words.language.title}
              onSave={(value) => onSaveCommon({ language: value as UiLanguage })}
              size="compact" value={form.language}>
              {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.nativeName}</option>)}
            </SavedSelect>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={words.words.help} title={words.words.title}>
          <SettingsRow layout="stacked" title={words.words.form}>
            <div className="grid w-full gap-3">
              <SavedTextField label={words.words.heading} maxLength={limits.title}
                onSave={(text) => onSaveCommon({ title: text || defaults.title })} required value={form.title} />
              <SavedTextField help={words.words.descriptionHelp} label={words.words.description}
                maxLength={limits.description} onSave={(text) => onSaveCommon({ description: text })}
                value={form.description} />
              <SavedTextField label={words.words.button} maxLength={limits.button}
                onSave={(text) => onSaveCommon({ buttonLabel: text || defaults.button })} placeholder={defaults.button}
                required value={form.buttonLabel} />
              <SavedTextField help={words.words.successHelp} label={words.words.success}
                maxLength={limits.success} onSave={(text) => onSaveCommon({ successMessage: text })}
                placeholder={defaults.successPlaceholder} value={form.successMessage} />
            </div>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup description={words.fields.help} title={words.fields.title}>
          <SettingsRow layout="stacked" title={words.fields.row}>
            <div className="grid w-full gap-2">
              {fieldsEditor}
              {fieldsError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{fieldsError}</p> : null}
            </div>
          </SettingsRow>
        </SettingsGroup>

        <PublicFormLookGroup onSave={(style) => onSaveCommon({ style })} style={form.style} />
        <PublicFormProtectionGroup challenge={form.challenge} disabled={pending}
          onSave={(challenge) => onSaveCommon({ challenge })} />
        <PublicFormLocationGroup disabled={pending} onSave={onSaveCommon} recordIpAddress={form.recordIpAddress}
          recordLocation={form.recordLocation} />
        <PublicFormAfterGroup
          footer={afterFooter}
          onSave={(redirectUrl) => onSaveCommon({ redirectUrl })}
          redirectUrl={form.redirectUrl}
          words={words.after}
        />
      </div>
      <div className="lg:sticky lg:top-4 lg:self-start">
        <PublicFormPreview
          frameTitle={words.preview.frame}
          html={previewHtml}
          note={words.preview.note}
          title={words.preview.title}
        />
      </div>
    </div>
  )
}
