import { createContext, useContext, type ReactNode } from 'react'
import { useActiveFinanceEntity } from '../finance-entities/active-entity'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import { readSettlementContext } from './boundary'
import type { FinanceNativeSettlementAdapter, SettlementSelection, SettlementEvidenceSelection } from './contracts'

export type SettlementSelectors = {
  clientPicker?: (props: { role?: 'debtor' | 'payer'; onSelect: (selection: SettlementSelection) => void; onClose: () => void }) => ReactNode
  evidencePicker?: (props: { onSelect: (selection: SettlementEvidenceSelection) => void;
    onClose: () => void }) => ReactNode
}
export type SettlementBinding = { adapter: FinanceNativeSettlementAdapter; selectors: SettlementSelectors }
const Binding = createContext<SettlementBinding | null>(null)
/** Does not register a route or grant permission. Parent supplies real authenticated transport/selectors. */
export const FinanceNativeSettlementProvider = ({ adapter, selectors, children }: SettlementBinding & {
  children: ReactNode
}) => <Binding.Provider value={{ adapter, selectors }}>{children}</Binding.Provider>
export const useSettlementBinding = () => useContext(Binding)
export const useSettlementContext = () => {
  const binding = useSettlementBinding()
  const admission = useFinancePageAdmission()
  const { activeEntityId, isLoading: entityLoading, entitySelectionInvalid } = useActiveFinanceEntity()
  return useFinancePageRead(['native-settlement-context', activeEntityId, entitySelectionInvalid], async () => {
    if (!binding || !admission.organizationId || !admission.teamId) throw new Error('Native binding unavailable')
    return readSettlementContext(await binding.adapter.context(), admission.organizationId, admission.teamId)
  }, Boolean(binding) && !entityLoading && !entitySelectionInvalid)
}
