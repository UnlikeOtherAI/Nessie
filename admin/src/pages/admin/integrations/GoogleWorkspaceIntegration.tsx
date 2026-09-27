import { type GoogleCapabilityId } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MailboxConnectionForm } from '../../../components/features/mailbox-connections/MailboxConnectionForm'
import { FormError } from '../../../components/shared/FormActions'
import { Section } from '../../../components/shared/PageBody'
import { useCommsProviders, useStartCommsConnection } from '../../../facades/connections/hooks'

/**
 * Google Workspace, concretely (plan §6.7): Sign in with Google with the four
 * capabilities as checkboxes, then where each account's Permissions widen or
 * block one at a time, then letting an agent act without asking, then another
 * email provider as the fallback for an address Google does not serve.
 *
 * The capabilities are the Google catalog's own; this only chooses which four
 * a first sign-in offers and says each in a person's words.
 */

const CHOICES: ReadonlyArray<GoogleCapabilityId> = ['gmail.read', 'gmail.compose', 'calendar.read', 'meet.create']

export const GoogleWorkspaceIntegration = () => {
  const { t } = useTranslation('settingsConnections')
  const providers = useCommsProviders()
  const start = useStartCommsConnection()
  // Reading mail and Meet are the Google connection's own default set.
  const [selected, setSelected] = useState<GoogleCapabilityId[]>(['gmail.read', 'meet.create'])
  const [error, setError] = useState<string | null>(null)
  const available = providers.data?.providers.some((entry) => entry.provider === 'google' && entry.available) ?? false

  const toggle = (id: GoogleCapabilityId) =>
    setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]))

  const signIn = async () => {
    setError(null)
    try {
      const result = await start.mutateAsync({ capabilities: [...selected], provider: 'google' })
      window.location.assign(result.authorizeUrl)
    } catch {
      setError(t('integrations.googleSignInFailed'))
    }
  }

  return (
    <>
      <Section
        description={t('integrations.googleDescription')}
        title={t('integrations.signInGoogle')}
      >
        {/* Where this deployment has no Google sign-in the choices stay, greyed,
            with the reason: what would be offered is still worth knowing. */}
        {providers.isSuccess && !available ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('integrations.googleNotConfigured')}
          </p>
        ) : null}
        <fieldset className="grid gap-2" data-testid="google-capabilities" disabled={!available}>
          <legend className="sr-only">{t('integrations.googleChoicesLabel')}</legend>
          {CHOICES.map((id) => (
            <label className={`flex items-start gap-3${available ? '' : ' opacity-60'}`} key={id}>
              <input
                checked={selected.includes(id)}
                className="mt-1"
                onChange={() => toggle(id)}
                type="checkbox"
              />
              <span>
                <span className="block text-sm font-medium text-[color:var(--tx)]">{t(`googleCapability.${id}.label`)}</span>
                <span className="block text-xs text-[color:var(--tx2)]">{t(`googleCapability.${id}.description`)}</span>
              </span>
            </label>
          ))}
          <div>
            <button
              className="admin-button admin-button-primary admin-button-compact"
              data-testid="sign-in-with-google"
              disabled={selected.length === 0 || start.isPending || !available}
              onClick={() => void signIn()}
              type="button"
            >
              {start.isPending ? t('integrations.openingGoogle') : t('integrations.continueGoogle')}
            </button>
          </div>
          <FormError>{error}</FormError>
        </fieldset>
      </Section>
      <Section title={t('integrations.permissions')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('integrations.googlePermissionsBody')}
        </p>
      </Section>
      <Section title={t('integrations.googleActingTitle')}>
        <p className="text-sm text-[color:var(--tx2)]">
          {t('integrations.googleActingBody')}
        </p>
      </Section>
      <Section
        description={
          t('integrations.otherEmailDescription')
        }
        title={t('integrations.otherEmail')}
      >
        <div>
          <MailboxConnectionForm scope="user" />
        </div>
      </Section>
    </>
  )
}
