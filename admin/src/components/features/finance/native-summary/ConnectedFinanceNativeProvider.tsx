import { settlementSelectors } from '../native-settlements/SettlementSelectors'
import { useMemo, type ReactNode } from 'react'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { createFinanceNativeIssuerGateway } from '../../../../facades/finance-native-issuer/gateway'
import { createFinanceNativeSettlementApiAdapter } from '../../../../facades/finance-native-settlements/api'
import { FinanceNativeSettlementProvider } from '../../../../facades/finance-native-settlements/provider'
import { FinanceNativeSeriesSchema } from '@nessie/schemas'
import { z } from 'zod'
import { FinanceNativeIntegrationProvider, type FinanceNativeIntegrationPorts } from './integration'

/** Shared production composition for Finance and its Clients entry points. Constructors perform no I/O. */
export const ConnectedFinanceNativeProvider = ({ children }: { children: ReactNode }) => {
  const api = useApiClient()
  const bindings = useMemo(() => {
    const gateway = createFinanceNativeIssuerGateway(api, async ledgerId => z.array(FinanceNativeSeriesSchema).max(100)
      .parse(await api.get('/api/finance/native/series?' + new URLSearchParams({ ledgerId }))))
    const adapter = createFinanceNativeSettlementApiAdapter(api, undefined, () => api.get('/api/finance/native/settlements/capabilities'))
    const ports: FinanceNativeIntegrationPorts = { issuer: { gateway },
      schedule: input => api.post('/api/finance/native/schedule/query', input),
      settlementInventory: ({ filter }) => ({ filter }),
      settlementPage: ({ settlementId }) => ({ source: { kind: 'settlement', settlementId } }),
    }
    return { ports, adapter }
  }, [api])
  return <FinanceNativeIntegrationProvider ports={bindings.ports}>
    <FinanceNativeSettlementProvider adapter={bindings.adapter} selectors={settlementSelectors}>
      {children}
    </FinanceNativeSettlementProvider>
  </FinanceNativeIntegrationProvider>
}
