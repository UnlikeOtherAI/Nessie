import { GOOGLE_CAPABILITIES, type GoogleCapabilityId } from '@nessie/schemas'
import { useState } from 'react'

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

const CHOICES: ReadonlyArray<{ id: GoogleCapabilityId; label: string }> = [
  { id: 'gmail.read', label: 'Read mail' },
  { id: 'gmail.compose', label: 'Send mail' },
  { id: 'calendar.read', label: 'Calendar' },
  { id: 'meet.create', label: 'Meet' },
]

const explains = (id: GoogleCapabilityId): string =>
  GOOGLE_CAPABILITIES.find((capability) => capability.id === id)?.explains ?? ''

export const GoogleWorkspaceIntegration = () => {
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
      setError('Google could not start the sign-in. Try again.')
    }
  }

  return (
    <>
      <Section
        description="Choose only what you want your agents to use. You can widen or narrow it later."
        title="Sign in with Google"
      >
        {/* Where this deployment has no Google sign-in the choices stay, greyed,
            with the reason: what would be offered is still worth knowing. */}
        {providers.isSuccess && !available ? (
          <p className="text-sm text-[color:var(--tx2)]">
            Google sign-in is not set up on this deployment. Ask an administrator, or connect the address
            below as another email provider.
          </p>
        ) : null}
        <fieldset className="grid gap-2" data-testid="google-capabilities" disabled={!available}>
          <legend className="sr-only">What agents may do</legend>
          {CHOICES.map((choice) => (
            <label className={`flex items-start gap-3${available ? '' : ' opacity-60'}`} key={choice.id}>
              <input
                checked={selected.includes(choice.id)}
                className="mt-1"
                onChange={() => toggle(choice.id)}
                type="checkbox"
              />
              <span>
                <span className="block text-sm font-medium text-[color:var(--tx)]">{choice.label}</span>
                <span className="block text-xs text-[color:var(--tx2)]">{explains(choice.id)}</span>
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
              {start.isPending ? 'Opening Google…' : 'Continue with Google'}
            </button>
          </div>
          <FormError>{error}</FormError>
        </fieldset>
      </Section>
      <Section title="Permissions">
        <p className="text-sm text-[color:var(--tx2)]">
          Each Google account’s page lists every capability, what Google granted, and what you blocked here.
          Widen one — Google asks you again for just that — or block one without asking Google at all.
        </p>
      </Section>
      <Section title="Let an agent act without asking">
        <p className="text-sm text-[color:var(--tx2)]">
          On a Google account’s page, under Acting on your behalf, you can let one agent send for you without
          approving each message. It never applies to a schedule, and never to something you did not see.
        </p>
      </Section>
      <Section
        description={
          'For an address Google does not serve, connect it with its password — any provider that offers '
          + 'IMAP and SMTP access. Nessie finds the mail servers and reads it live, without copying it.'
        }
        title="Other email provider"
      >
        <div>
          <MailboxConnectionForm scope="user" />
        </div>
      </Section>
    </>
  )
}
