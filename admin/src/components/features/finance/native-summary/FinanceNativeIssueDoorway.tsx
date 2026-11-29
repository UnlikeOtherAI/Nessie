import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useSearchParams } from 'react-router-dom'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { FinanceNativeIssueAction } from '../native-actions'
import { PreparationDoorway } from '../native-preparations/PreparationDoorway'
import { DocumentProposals } from '../native-preparations/DocumentProposals'
import { preparationPath } from '../../../../facades/finance-native-preparations/api'
import { hasNativeAction, useFinanceNativeHomeContext } from '../../../../facades/finance-native-summary/reads'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useFinanceNativeIntegration } from './integration'

/** A saved draft supplies intent; selected-team context supplies the ledger, never an invented id. */
export const FinanceNativeIssueDoorway = ({ draftId }: { draftId: string }) => {
  const context = useFinanceNativeHomeContext()
  const ports = useFinanceNativeIntegration()
  const open = useOpenRoute()
  const [params] = useSearchParams()
  const reviewing = FinanceNativeIdSchema.safeParse(params.get('proposal')).success
  const ledgerId = context.data?.ledger?.id
  if (!ledgerId || !context.canUse()) return null
  const canCreate = Boolean(context.data && hasNativeAction(context.data, { resourceType: 'finance_invoice', action: 'create' }))
  const canView = Boolean(context.data && hasNativeAction(context.data, { resourceType: 'finance_invoice', action: 'view' }))
  return <div className="grid gap-3">
    {canView ? <DocumentProposals ledgerId={ledgerId} subjectId={draftId} stage="invoicePrepare" canApprove={canCreate}
      onCompleted={id => { if (id && context.canUse()) void open(preparationPath('invoice', id)) }} /> : null}
    <div className="flex flex-wrap gap-3">
      {canCreate && !reviewing ? <FinanceNativeIssueAction ledgerId={ledgerId} draftId={draftId}
        gateway={ports.issueGateway}
        beforeOpen={async () => { if (!context.canUse()) throw new Error('Retired Finance issue doorway') }}
        onRecorded={id => { if (context.canUse()) void open(preparationPath('invoice', id)) }}
        onConfigureIssuer={() => { if (context.canUse()) void open(financeSettingsPath('issuer')) }} /> : null}
      {canView ? <PreparationDoorway kind="invoice" origin={{ draftId }} canUse={context.canUse} /> : null}
    </div>
  </div>
}
