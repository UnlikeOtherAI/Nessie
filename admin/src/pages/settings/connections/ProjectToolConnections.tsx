import type { AccountRecord } from '@nessie/schemas'
import { useState } from 'react'

import { AccountsList } from '../../../components/features/accounts/AccountsList'
import { EmptyState } from '../../../components/shared/EmptyState'
import { FormError } from '../../../components/shared/FormActions'
import {
  PROVIDER_LABEL,
  useBoardSourceProviders,
  useStartConnection,
  type BoardSourceConnectionRecord,
} from '../../../facades/board-sources/hooks'

/**
 * The accounts a person has connected for project boards: the ways to connect
 * one, and the accounts themselves as rows of the one list. An account's page
 * signs in again, removes it, and lists the projects syncing through it.
 *
 * This is the connection's home: a source in a project *names* one of these,
 * but the authority is the person's, so it is managed here beside their other
 * connected accounts rather than inside somebody's project.
 */
export const ProjectToolConnections = ({
  accounts,
  loading,
}: {
  accounts: AccountRecord[]
  loading: boolean
}) => {
  const { data: providers = [] } = useBoardSourceProviders()
  const startConnection = useStartConnection()
  const [error, setError] = useState<string | null>(null)

  const connect = (provider: BoardSourceConnectionRecord['provider']) => {
    setError(null)
    startConnection.mutate(
      { provider },
      {
        onError: (cause) => setError(cause instanceof Error ? cause.message : 'Could not start the sign-in'),
        onSuccess: ({ authorizeUrl }) => {
          window.open(authorizeUrl, 'nessie-board-source', 'width=620,height=760')
        },
      },
    )
  }

  // Only providers this deployment can actually sign in to. One that is
  // reachable by a pasted key alone gets no button here: the key is pasted
  // where it is aimed, in a project's connected tools, and a button that
  // could only answer "no sign-in app is configured" is a dead end.
  const signInProviders = providers.filter((entry) => entry.methods.includes('oauth'))
  const keyOnly = providers.filter((entry) => !entry.methods.includes('oauth') && entry.apiKeyForm)

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[color:var(--tx)]">Tickets and code</h2>
          <p className="mt-1 text-sm text-[color:var(--tx2)]">
            Connect an account once, then bring any of its boards into a project from that
            project&rsquo;s settings. Syncing runs as you, and sees exactly what you can see.
          </p>
          {keyOnly.length > 0 ? (
            <p className="mt-1 text-sm text-[color:var(--tx3)]">
              {keyOnly.map((entry) => PROVIDER_LABEL[entry.provider]).join(', ')}
              {keyOnly.length === 1 ? ' connects' : ' connect'} with a key, pasted in a project&rsquo;s
              settings. The account appears here afterwards.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {signInProviders.map(({ provider }) => (
            <button
              className="admin-button admin-button-compact"
              disabled={startConnection.isPending}
              key={provider}
              onClick={() => connect(provider)}
              type="button"
            >
              Connect {PROVIDER_LABEL[provider]}
            </button>
          ))}
        </div>
      </div>

      <FormError>{error ?? undefined}</FormError>

      <AccountsList
        accounts={accounts}
        empty={(
          <EmptyState title="Nothing connected">
            Nothing is syncing yet. Connecting an account here does not change any board on its own —
            a member of a project points it at that project afterwards.
          </EmptyState>
        )}
        label="Your ticket and code accounts"
        loading={loading}
      />
    </section>
  )
}
