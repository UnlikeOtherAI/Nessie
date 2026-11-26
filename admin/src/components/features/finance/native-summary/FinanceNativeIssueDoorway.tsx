import { FinanceNativeIssueAction } from '../native-actions'
import { useFinanceNativeHomeContext } from '../../../../facades/finance-native-summary/reads'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useFinanceNativeIntegration } from './integration'

/** A saved draft supplies intent; selected-team context supplies the ledger, never an invented id. */
export const FinanceNativeIssueDoorway = ({ draftId }: { draftId: string }) => {
  const context = useFinanceNativeHomeContext()
  const ports = useFinanceNativeIntegration()
  const open = useOpenRoute()
  const ledgerId = context.data?.ledger?.id
  if (!ledgerId || !context.canUse()) return null
  return <FinanceNativeIssueAction ledgerId={ledgerId} draftId={draftId} gateway={ports.issueGateway}
    beforeOpen={async () => { if (!context.canUse()) throw new Error('Retired Finance issue doorway') }}
    onConfigureIssuer={() => { if (context.canUse()) void open('/finance/live/issuer') }} />
}
