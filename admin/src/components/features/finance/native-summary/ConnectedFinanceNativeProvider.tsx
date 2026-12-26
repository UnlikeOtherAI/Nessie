import { settlementSelectors } from '../native-settlements/SettlementSelectors'
import { useEffect, useMemo, type ReactNode } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { ApiClientProvider as CoreApiClientProvider } from '@nessie/client-core'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { ActiveFinanceEntityProvider, useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
import { financeBookClient, FinanceBookScopeContext, isFinanceRecordAddress } from '../../../../facades/finance-entities/book-scope'
import { createConnectedFinanceNativeActionGateway } from '../../../../facades/finance-native-actions/gateway'
import { createFinanceNativeDocumentsHttpReader } from '../../../../facades/finance-native-summary/document-reader'
import { createArtifact, downloadArtifact } from '../../../../facades/finance-native-preparations/api'
import { readTeamContentContext, runInTeamContent } from '../../../../lib/team-content-context'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { createFinanceNativeIssuerGateway } from '../../../../facades/finance-native-issuer/gateway'
import { createFinanceNativeSettlementApiAdapter } from '../../../../facades/finance-native-settlements/api'
import { FinanceNativeSettlementProvider } from '../../../../facades/finance-native-settlements/provider'
import { FinanceNativeSeriesSchema } from '@nessie/schemas'
import { NativeDocumentDetailSchema } from '../../../../facades/finance-native-documents/contracts'
import { z } from 'zod'
import { FinanceNativeIntegrationProvider, type FinanceNativeIntegrationPorts } from './integration'

function ConnectedFinanceNativeInner({ children }: { children: ReactNode }) {
  const api = useApiClient()
  const readToken = useOptionalAuthSession()?.readCurrentToken
  const { activeEntityId } = useActiveFinanceEntity()
  const bindings = useMemo(() => {
    const gateway = createFinanceNativeIssuerGateway(
      api,
      async ledgerId => {
        const params = new URLSearchParams({ ledgerId })
        if (activeEntityId) params.set('entityId', activeEntityId)
        return z.array(FinanceNativeSeriesSchema).max(100)
          .parse(await api.get('/api/v1/finance/native/series?' + params.toString()))
      },
      activeEntityId,
    )
    const capabilitiesPath = activeEntityId
      ? '/api/v1/finance/native/settlements/capabilities?' + new URLSearchParams({ entityId: activeEntityId }).toString()
      : '/api/v1/finance/native/settlements/capabilities'
    const adapter = createFinanceNativeSettlementApiAdapter(
      api,
      undefined,
      () => api.get(capabilitiesPath),
      activeEntityId,
    )
    const documents = createFinanceNativeDocumentsHttpReader(api)
    const actions = createConnectedFinanceNativeActionGateway(api, gateway, documents)
    const ports: FinanceNativeIntegrationPorts = { issuer: { gateway }, issueGateway: actions, creditGateway: actions,
      documentArtifacts: { formats: ['pdf'], open: async (input, canUse) => {
        const { kind, documentId, format, snapshot: { ledgerId } } = input
        if (!canUse()) return
        const context = readTeamContentContext()
        // Country and retained document identity come from the authenticated reader.
        const value = await runInTeamContent(context, () => documents.getDocument(input))
        const detail = NativeDocumentDetailSchema.parse(value)
        const document = detail.document.value
        if (!canUse() || document.id !== documentId || document.kind !== kind
          || document.evidenceHash !== input.evidenceHash)
          throw new Error('Issued document changed')
        // Server resolves the retained issued artifact and its historical issuer-version locale
        // without needing issuer:view access.
        const artifact = await runInTeamContent(context,
          () => createArtifact(api, { ledgerId, documentId, kind, format }))
        if (canUse()) await downloadArtifact({ ledgerId, kind, artifact, filename: document.number + '.' + format,
          token: readToken?.() ?? null, context, canUse })
      } },
      schedule: input => api.post('/api/v1/finance/native/schedule/query', input),
      settlementInventory: ({ filter }) => ({ filter }),
      settlementPage: ({ settlementId }) => ({ source: { kind: 'settlement', settlementId } }),
    }
    return { ports, adapter }
  }, [activeEntityId, api, readToken])
  return <FinanceNativeIntegrationProvider ports={bindings.ports}>
    <FinanceNativeSettlementProvider adapter={bindings.adapter} selectors={settlementSelectors}>
      {children}
    </FinanceNativeSettlementProvider>
  </FinanceNativeIntegrationProvider>
}

/**
 * A link to one record names its business when the team keeps books for more than one. It is written
 * into the address the way the business switcher writes it, so every way of reaching a record is covered.
 */
function useFinanceRecordAddress() {
  const { activeEntity, hasMultiple } = useActiveFinanceEntity()
  const { pathname, search, state } = useLocation()
  const [, setSearchParams] = useSearchParams()
  const business = hasMultiple && !new URLSearchParams(search).has('entityId')
    && isFinanceRecordAddress(pathname, search) ? activeEntity?.id : undefined
  useEffect(() => {
    if (!business) return
    setSearchParams(current => {
      const next = new URLSearchParams(current)
      next.set('entityId', business)
      return next
    }, { replace: true, state })
  }, [business, setSearchParams, state])
}

/** Everything below reads and writes the books of the selected business, and of no other. */
function FinanceBookProvider({ children }: { children: ReactNode }) {
  const api = useApiClient()
  const { bookEntityId, bookReady } = useActiveFinanceEntity()
  useFinanceRecordAddress()
  const client = useMemo(() => financeBookClient(api, bookEntityId), [api, bookEntityId])
  const scope = useMemo(() => ({ entityId: bookEntityId, ready: bookReady }), [bookEntityId, bookReady])
  return <FinanceBookScopeContext.Provider value={scope}>
    <CoreApiClientProvider client={client}>{children}</CoreApiClientProvider>
  </FinanceBookScopeContext.Provider>
}

/** The selected business and its books, for the pages that need nothing else from Finance. */
export const FinanceBooksProvider = ({ children }: { children: ReactNode }) => (
  <ActiveFinanceEntityProvider>
    <FinanceBookProvider>{children}</FinanceBookProvider>
  </ActiveFinanceEntityProvider>
)

/** Shared production composition for Finance and its Clients entry points. Constructors perform no I/O. */
export const ConnectedFinanceNativeProvider = ({ children }: { children: ReactNode }) => (
  <FinanceBooksProvider>
    <ConnectedFinanceNativeInner>{children}</ConnectedFinanceNativeInner>
  </FinanceBooksProvider>
)
