import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { PersonalAccountsList, type PersonalAccounts } from './PersonalAccountsList'
import { QueryState } from '../../../components/shared/QueryState'
import { EmptyState } from '../../../components/shared/EmptyState'
import { FormError } from '../../../components/shared/FormActions'
import {
  PROVIDER_LABEL,
  useBoardSourceProviders,
  useStartConnection,
  type BoardSourceConnectionRecord,
} from '../../../facades/board-sources/hooks'

export const useProjectConnections = () => {
  const { t } = useTranslation('settingsConnections')
  const providerQuery = useBoardSourceProviders()
  const providers = providerQuery.isError ? [] : providerQuery.data ?? []
  const startConnection = useStartConnection()
  const [error, setError] = useState<string | null>(null)

  const connect = (provider: BoardSourceConnectionRecord['provider']) => {
    setError(null)
    startConnection.mutate(
      { provider, ...(provider === 'trello'
        ? { resumeState: new URLSearchParams(window.location.search).get('boardState') ?? undefined } : {}) },
      {
        onError: (cause) => setError(cause instanceof Error ? cause.message : t('projectTools.connectError')),
      },
    )
  }

  // Only providers this deployment can actually sign in to. One that is
  // reachable by a pasted key alone gets no button here: the key is pasted
  // where it is aimed, in a project's connected tools, and a button that
  // could only answer "no sign-in app is configured" is a dead end.
  const signInProviders = providers.filter((entry) => entry.methods.includes('oauth'))
  const keyOnly = providers.filter((entry) => !entry.methods.includes('oauth') && entry.apiKeyForm)

  return { t, error, providerQuery, startConnection, connect, signInProviders, keyOnly }
}

/**
 * The accounts a person has connected for project boards: the ways to connect
 * one, and the accounts themselves as rows of the one list. An account's page
 * signs in again, removes it, and lists the projects syncing through it.
 *
 * This is the connection's home: a source in a project *names* one of these,
 * but the authority is the person's, so it is managed here beside their other
 * connected accounts rather than inside somebody's project.
 */
export const ProjectToolConnections = ({ accounts, query }: PersonalAccounts) => {
  const { t, error, providerQuery, startConnection, connect, signInProviders, keyOnly } = useProjectConnections()
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[color:var(--tx)]">{t('projectTools.title')}</h2>
          <p className="mt-1 text-sm text-[color:var(--tx2)]">{t('projectTools.description')}</p>
          {keyOnly.length > 0 ? (
            <p className="mt-1 text-sm text-[color:var(--tx3)]">
              {t('projectTools.keyOnly', {
                providers: keyOnly.map((entry) => PROVIDER_LABEL[entry.provider]).join(', '),
              })}
            </p>
          ) : null}
        </div>
        <QueryState query={providerQuery} errorLabel={t('projectTools.loadError')}
          loadingLabel={t('projectTools.title')}>
          {() => (
            <div className="flex flex-wrap gap-2">
              {signInProviders.map(({ provider }) => (
                <button
                  className="admin-button admin-button-compact"
                  disabled={startConnection.isPending}
                  key={provider}
                  onClick={() => connect(provider)}
                  type="button"
                >
                  {t('projectTools.connect', { provider: PROVIDER_LABEL[provider] })}
                </button>
              ))}
            </div>
          )}
        </QueryState>
      </div>

      <FormError>{error ?? undefined}</FormError>

      <PersonalAccountsList
        accounts={accounts}
        empty={(
          <EmptyState title={t('projectTools.emptyTitle')}>{t('projectTools.emptyBody')}</EmptyState>
        )}
        label={t('table.label')}
        query={query}
      />
    </section>
  )
}
