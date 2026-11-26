import { createContext, useContext, type ComponentProps, type ReactNode } from 'react'
import type { FinanceNativeIssuerPage } from '../native-issuer'
import type { FinanceNativeIssueAction, FinanceNativeCreditAction } from '../native-actions'
import type { FinanceNativeSettlementInventory, FinanceNativeSettlementPage } from '../native-settlements'
import type { FinanceNativeDocumentsReader, FinanceNativeDocumentArtifacts } from
  '../../../../facades/finance-native-documents/contracts'
import type { NativeSummaryTransport } from '../../../../facades/finance-native-summary/load'
import type { SettlementFilter } from '../../../../facades/finance-native-settlements/contracts'

/** Parent-owned bindings remain explicit. Missing ports neither manufacture data nor enable an effect. */
export type FinanceNativeIntegrationPorts = {
  issuer?: ComponentProps<typeof FinanceNativeIssuerPage>
  issueGateway?: ComponentProps<typeof FinanceNativeIssueAction>['gateway']
  creditGateway?: ComponentProps<typeof FinanceNativeCreditAction>['gateway']
  documentOperation?: FinanceNativeDocumentsReader['getOperation']
  documentArtifacts?: FinanceNativeDocumentArtifacts
  schedule?: NativeSummaryTransport['getSchedule']
  settlementInventory?: (input: { ledgerId: string; filter: SettlementFilter | null }) =>
    ComponentProps<typeof FinanceNativeSettlementInventory>
  settlementPage?: (input: { ledgerId: string; settlementId: string }) =>
    ComponentProps<typeof FinanceNativeSettlementPage>
}
const Context = createContext<FinanceNativeIntegrationPorts>({})
export const FinanceNativeIntegrationProvider = ({ ports, children }: {
  ports: FinanceNativeIntegrationPorts; children?: ReactNode
}) => <Context.Provider value={ports}>{children}</Context.Provider>
export const useFinanceNativeIntegration = () => useContext(Context)
