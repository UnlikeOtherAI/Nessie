import { openExternalAuthorizationUrl } from '../../../lib/open-external-url'
import type { AccountRecord, IntegrationSlug } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CloudBrowserPanel } from '../../../components/features/browser-cloud/CloudBrowserPanel'
import { DeepWaterTeamControls } from '../../../components/features/deep-water/DeepWaterTeamControls'
import { MemoryConnectionPanel } from '../../../components/features/memory/MemoryConnectionPanel'
import { FormError } from '../../../components/shared/FormActions'
import { Section } from '../../../components/shared/PageBody'
import { PROVIDER_LABEL, useBoardSourceProviders, useStartConnection } from '../../../facades/board-sources/hooks'
import { useCommsProviders, useStartCommsConnection } from '../../../facades/connections/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { LocalOllamaSection } from '../../../components/features/local-inference/LocalOllamaSection'
import { GoogleWorkspaceIntegration } from './GoogleWorkspaceIntegration'

/**
 * How each integration connects, on its page: the existing flow for that
 * service, never a second one — the same sign-in starts, the same key forms,
 * DeepWater's own team controls, the cloud browser's own panel, the local
 * AI section Connected accounts already has, and memory's connection check.
 */

const CommsSignIn = ({ provider }: { provider: 'microsoft' | 'slack' }) => {
  const { t } = useTranslation('settingsConnections')
  const providers = useCommsProviders()
  const start = useStartCommsConnection()
  const [error, setError] = useState<string | null>(null)
  const name = provider === 'slack' ? 'Slack' : 'Microsoft'
  const available = providers.data?.providers.some((entry) => entry.provider === provider && entry.available) ?? false
  return (
    <Section title={t(provider === 'slack' ? 'integrations.connectSlack' : 'integrations.signInMicrosoft')}>
      {providers.isSuccess && !available ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('integrations.notConfigured', { service: name })}
        </p>
      ) : (
        <div>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={start.isPending || !available}
            onClick={() => {
              setError(null)
              start.mutate(provider, {
                onError: () => setError(t('integrations.connectFailed', { service: name })),
                onSuccess: async (result) => {
                  try {
                    if (await openExternalAuthorizationUrl(result.authorizeUrl) === 'browser') {
                      window.location.assign(result.authorizeUrl)
                    }
                  } catch { setError(t('integrations.connectFailed', { service: name })) }
                },
              })
            }}
            type="button"
          >
            {t(provider === 'slack' ? 'integrations.connectSlack' : 'integrations.signInMicrosoft')}
          </button>
        </div>
      )}
      <FormError>{error}</FormError>
    </Section>
  )
}

const TicketsSignIn = ({ provider }: { provider: 'jira' | 'linear' | 'github' | 'trello' }) => {
  const { t } = useTranslation('settingsConnections')
  const providers = useBoardSourceProviders()
  const start = useStartConnection()
  const [error, setError] = useState<string | null>(null)
  const entry = (providers.data ?? []).find((candidate) => candidate.provider === provider)
  const name = PROVIDER_LABEL[provider]
  return (
    <Section title={t('integrations.connectService', { service: name })}>
      {providers.isSuccess && !entry ? (
        <p className="text-sm text-[color:var(--tx2)]">{t('integrations.notConfigured', { service: name })}</p>
      ) : entry && !entry.methods.includes('oauth') ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('integrations.keyConnection', { service: name })}
        </p>
      ) : (
        <div>
          <button
            className="admin-button admin-button-primary admin-button-compact"
            disabled={start.isPending || !entry}
            onClick={() => {
              setError(null)
              start.mutate({ provider }, {
                onError: () => setError(t('integrations.connectFailed', { service: name })),
                onSuccess: ({ authorizeUrl }) => {
                  window.open(authorizeUrl, 'nessie-board-source', 'width=620,height=760')
                },
              })
            }}
            type="button"
          >
            {t('integrations.connectService', { service: name })}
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
  const { t } = useTranslation('settingsConnections')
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
        <Section title={t('integrations.enableForTeam')}>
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
    case 'memory':
      return <MemoryConnectionPanel />
  }
}
