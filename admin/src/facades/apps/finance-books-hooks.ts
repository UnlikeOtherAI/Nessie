import { useEffect, useRef } from 'react'
import { useFinancePageRead } from '../finance-page-read'
import { financeLeaseValid } from '../finance-clients/model'
import { FinanceBooksSetupSchema, FinanceBooksPreparationSchema, FinanceBooksMutationSchema,
  type FinanceBooksConfigure, type FinanceBooksRetire } from '@nessie/schemas'
import { appKeys } from './keys'
import { ApiClientError } from '@nessie/client-core'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'

export const booksPath = (connectionId: string) => '/api/finance/books/connections/' + encodeURIComponent(connectionId)
export const booksErrorKey = (error: unknown): string => {
  const code = error instanceof ApiClientError ? error.code : ''
  const reasons: Record<string, string> = {
    FINANCE_BOOKS_POLICY_VIEW_DENIED: 'viewDenied', FINANCE_BOOKS_POLICY_ADMIN_DENIED: 'adminDenied',
    FINANCE_BOOKS_AUTHORITY_DENIED: 'authorityDenied', FINANCE_BOOKS_AUTHORITY_UNAVAILABLE: 'authorityUnavailable',
    FINANCE_BOOKS_AUTHORITY_NOT_FOUND: 'authorityDenied', FINANCE_BOOKS_AUTHORITY_PILOT_DENIED: 'pilotDenied',
    FINANCE_BOOKS_CONNECTION_MISSING: 'connectionMissing', FINANCE_BOOKS_CONNECTION_INACTIVE: 'connectionInactive',
    FINANCE_BOOKS_PROVIDER_UNSUPPORTED: 'providerUnsupported', FINANCE_BOOKS_BOOKS_MISSING: 'booksMissing',
    FINANCE_BOOKS_CREDENTIAL_MISSING: 'credentialMissing', FINANCE_BOOKS_CREDENTIAL_REJECTED: 'credentialRejected',
    FINANCE_BOOKS_PROVIDER_DENIED: 'providerDenied', FINANCE_BOOKS_BOOKS_NOT_AUTHORIZED: 'booksNotAuthorized',
    FINANCE_BOOKS_SOURCE_UNPROVEN: 'sourceUnproven', FINANCE_BOOKS_BOOKS_CLAIMED: 'booksClaimed',
    FINANCE_BOOKS_PREPARATION_EXPIRED: 'preparationExpired', FINANCE_BOOKS_BINDING_CHANGED: 'bindingChanged',
    FINANCE_BOOKS_GENERATION_CONFLICT: 'bindingChanged', FINANCE_BOOKS_ALREADY_CONFIGURED: 'bindingChanged',
    FINANCE_BOOKS_PREPARATION_USED: 'bindingChanged', FINANCE_BOOKS_KEY_CONFLICT: 'bindingChanged',
  }
  return 'books.errors.' + (reasons[code ?? ''] ?? 'unavailable')
}
/** Ephemeral selected-principal/team reads. Never persist books metadata or lend it to the page assistant. */
export const useFinanceBooks = (connectionId: string, identity: string, visible: boolean) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const me = useOptionalAuthSession()?.me
  const currentScope = (setup: { organizationId: string; teamId: string; connection: { id: string } }) => {
    if (!me || setup.organizationId !== me.context.organizationId || setup.teamId !== me.context.teamId
      || setup.connection.id !== connectionId)
      throw new ApiClientError('Current books scope changed', 'FINANCE_BOOKS_BINDING_CHANGED', 409)
  }
  const query = useFinancePageRead(appKeys.books(identity, connectionId, visible), async () => {
    const setup = FinanceBooksSetupSchema.parse(await api.get(booksPath(connectionId)))
    currentScope(setup)
    return setup
  }, visible)
  const live = useRef({ mounted: true, identity })
  live.current.identity = identity
  useEffect(() => { const current = live.current; current.mounted = true
    return () => { current.mounted = false } }, [])
  const perform = async <T,>(work: () => Promise<T>): Promise<T> => {
    const startedAt = Date.now()
    const current = () => live.current.mounted && live.current.identity === identity && visible
      && query.canUse() && financeLeaseValid(startedAt, Date.now(), startedAt)
    if (!current()) throw new ApiClientError('Current books scope changed', 'FINANCE_BOOKS_BINDING_CHANGED', 409)
    const value = await runInAdmittedTeamContent(context, work)
    if (!current()) throw new ApiClientError('Current books scope changed', 'FINANCE_BOOKS_BINDING_CHANGED', 409)
    return value
  }
  const prepare = useMutation({ mutationFn: () => perform(async () => {
    const value = FinanceBooksPreparationSchema.parse(await api.post(booksPath(connectionId) + '/prepare', {}))
    currentScope(value.setup)
    return value
  }) })
  const configure = useMutation({ mutationFn: (input: FinanceBooksConfigure) => perform(async () =>
    FinanceBooksMutationSchema.parse(await api.put(booksPath(connectionId), input))) })
  const retire = useMutation({ mutationFn: (input: FinanceBooksRetire) => perform(async () =>
    FinanceBooksMutationSchema.parse(await api.post(booksPath(connectionId) + '/retire', input))) })
  return { query, prepare, configure, retire }
}
