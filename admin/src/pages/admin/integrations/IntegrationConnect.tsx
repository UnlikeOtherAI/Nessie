import type { AccountRecord, IntegrationSlug } from '@nessie/schemas'
import { useState } from 'react'

import { CloudBrowserPanel } from '../../../components/features/browser-cloud/CloudBrowserPanel'
import { DeepWaterTeamControls } from '../../../components/features/deep-water/DeepWaterTeamControls'
import { FormError } from '../../../components/shared/FormActions'
import { Section } from '../../../components/shared/PageBody'
import { PROVIDER_LABEL, useBoardSourceProviders, useStartConnection } from '../../../facades/board-sources/hooks'
import { useCommsProviders, useStartCommsConnection } from '../../../facades/connections/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { LocalOllamaSection } from '../../settings/connections/LocalOllamaSection'
import { GoogleWorkspaceIntegration } from './GoogleWorkspaceIntegration'

/**
 * How each integration connects, on its page: the existing flow for that
 * service, never a second one — the same sign-in starts, the same key forms,
 * DeepWater's own team controls, the cloud browser's own panel and the local
 * AI section Connected accounts already has.
 */

const CommsSignIn = ({ provider }: { provider: 'microsoft' | 'slack' }) => {
  const providers = useCommsProviders()
  const start = useStartCommsConnection()
  const [error, setError] = useState<string | null>(null)
  const name = provider === 'slack' ? 'Slack' : 'Microsoft'
  const available = providers.data?.providers.some((entry) => entry.provider === provider && entry.available) ?? false
  return (
    <Section title={provider === 'slack' ? 'Connect Slack' : 'Sign in with Microsoft'}>
      {providers.isSuccess && !available ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {name} is not set up on this deployment. Ask an administrator.
        </p>
      ) : (
        <div>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={start.isPending || !available}
            onClick={() => {
              setError(null)
              start.mutate(provider, {
                onError: () => setError(`${name} could not start the connection. Try again.`),
                onSuccess: (result) => window.location.assign(result.authorizeUrl),
              })
            }}
            type="button"
          >
            {provider === 'slack' ? 'Connect Slack' : 'Sign in with Microsoft'}
          </button>
        </div>
      )}
      <FormError>{error}</FormError>
    </Section>
  )
}

const TicketsSignIn = ({ provider }: { provider: 'jira' | 'linear' | 'github' | 'trello' }) => {
  const providers = useBoardSourceProviders()
  const start = useStartConnection()
  const [error, setError] = useState<string | null>(null)
  const entry = (providers.data ?? []).find((candidate) => candidate.provider === provider)
  const name = PROVIDER_LABEL[provider]
  return (
    <Section title={`Connect ${name}`}>
      {providers.isSuccess && !entry ? (
        <p className="text-sm text-[color:var(--tx2)]">{name} is not set up on this deployment. Ask an administrator.</p>
      ) : entry && !entry.methods.includes('oauth') ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {name} connects with a key, pasted in a project’s settings where its boards are brought in. The account
          then appears here and on Connected accounts.
        </p>
      ) : (
        <div>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={start.isPending || !entry}
            onClick={() => {
              setError(null)
              start.mutate({ provider }, {
                onError: (cause) => setError(cause instanceof Error ? cause.message : 'Could not start the sign-in.'),
                onSuccess: ({ authorizeUrl }) => {
                  window.open(authorizeUrl, 'nessie-board-source', 'width=620,height=760')
                },
              })
            }}
            type="button"
          >
            Connect {name}
          </button>
        </div>
      )}
      <FormError>{error}</FormError>
    </Section>
  )
}

export const IntegrationConnect = ({
  accounts,
  slug,
}: {
  accounts: AccountRecord[]
  slug: IntegrationSlug
}) => {
  const { me } = useAuthSession()
  switch (slug) {
    case 'google-workspace':
      return <GoogleWorkspaceIntegration />
    case 'microsoft-365':
      return <CommsSignIn provider="microsoft" />
    case 'slack':
      return <CommsSignIn provider="slack" />
    case 'jira':
    case 'linear':
    case 'github':
    case 'trello':
      return <TicketsSignIn provider={slug} />
    case 'deep-water':
      return (
        <Section title="Turn it on for your team">
          <DeepWaterTeamControls />
        </Section>
      )
    case 'cloud-browser':
      // Once the person's own account exists, its row below opens its page,
      // where the key, the home page and Disconnect live.
      return accounts.some((account) => account.scope === 'person')
        ? null
        : <CloudBrowserPanel scope="user" teamId={me?.context.teamId ?? null} />
    case 'local-ai':
      return <LocalOllamaSection />
  }
}
