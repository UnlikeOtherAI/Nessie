import { settlementSelectors } from '../native-settlements/SettlementSelectors'
import { useMemo, type ReactNode } from 'react'
import { defaultInvoiceLocaleForCountry } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { ActiveFinanceEntityProvider, useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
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
        // Resolve issue-time historical issuer configuration so older documents retain their original locale.
        const issuerState = await runInTeamContent(
          context,
          () => gateway.issuer(ledgerId, document.authority.issuer.configurationVersion),
        ).catch(() => null)
        const locale = issuerState?.appearance?.documentLocale
          ?? defaultInvoiceLocaleForCountry(document.issuerConfiguration.issuingCountryCode)
        const artifact = await runInTeamContent(context, () => createArtifact(api, { ledgerId, documentId, kind, format, locale }))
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

/** Shared production composition for Finance and its Clients entry points. Constructors perform no I/O. */
export const ConnectedFinanceNativeProvider = ({ children }: { children: ReactNode }) => (
  <ActiveFinanceEntityProvider>
    <ConnectedFinanceNativeInner>{children}</ConnectedFinanceNativeInner>
  </ActiveFinanceEntityProvider>
)
