import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_SIGNUP_FORM_STYLES,
  NEWSLETTER_SIGNUP_LIMITS,
  type NewsletterSignupFormStyle,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../facades/comms-newsletter/hooks'
import { Switch } from '../../../primitives/Switch'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../shared/SettingsRows'
import { useNewsletterRefusal } from '../newsletter/newsletter-errors'
import { SavedTextField } from '../newsletter/SavedFields'

/**
 * The settings groups every public form has, signup or contact: how it looks,
 * the managed challenge, and where a person lands after the form. Each row
 * saves its own change as it is made and says a refusal beside itself.
 */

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
  const [error, setError] = useState('')
  return (
    <SettingsGroup description={t('forms.setup.protection.help')} title={t('forms.setup.protection.title')}>
      {provider ? (
        <SettingsRow description={t(`forms.setup.protection.challengeHelp.${provider.provider}`)}
          title={t('forms.setup.protection.challenge')}>
          <div className="grid justify-items-end gap-1">
            <Switch checked={challenge} disabled={disabled} label={t('forms.setup.protection.challenge')}
              onChange={(checked) => {
                setError('')
                onSave(checked).catch((failure: unknown) => setError(refusal(failure, t('errors.notSaved'))))
              }} />
            {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
          </div>
        </SettingsRow>
      ) : (
        <SettingsLinkRow description={t('forms.setup.protection.noProvider')} title={t('forms.setup.protection.challenge')}
          to="/comms/newsletter?tab=settings" />
      )}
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
