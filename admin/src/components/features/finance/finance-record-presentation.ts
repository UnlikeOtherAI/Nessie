import { projectTaxDocuments } from './tax-document-presentation'
import { projectTaxTreatments } from './tax-treatment-presentation'
import { projectCreditDocuments } from './credit-document-presentation'
import { projectReceiptRecord } from './receipt-record'
import { projectLedgerRecord } from './ledger-record'
import { projectBusinessRecord } from './business-record'
import { projectReportRecord } from './report-record'
import { projectScheduleForm } from './schedule-form'
import { projectTemplateFields, projectTemplateRecord } from './template-record'
import { projectPreferencesRecord } from './preferences-record'
import type { FinanceSession } from './finance-records'
import type { MockScreen } from './mock-types'
import { projectReceiptIntake } from './intake-projection'
import { projectReceiptSources } from './receipt-source'
import { projectIntakeRule } from './intake-rules'
import { projectCollectionControls } from './collection-presentation'
import { projectCollectionTags } from './collection-tags'
import { projectHomeRecord } from './home-projection'
import { projectCashHandoff } from './cash-handoff-presentation'
import { projectCashIntegrity } from './cash-integrity-presentation'
import { projectAgentRecord } from './agent-presentation'
import { projectReceiptSupplierControls } from './supplier-projection'
import { projectScanRecovery } from './scan-recovery-presentation'
import { projectSourceEvidence } from './source-evidence-presentation'
import { projectTransactionFamily } from './transaction-family-presentation'
import { projectPaymentTask } from './payment-task-presentation'

export const projectFinanceRecords = (source: MockScreen, id: string, session: FinanceSession,
  screens: Record<string, MockScreen> = {}): MockScreen => {
  let screen = projectReceiptRecord(source, id, session)
  screen = projectLedgerRecord(screen, id, session)
  screen = projectReceiptSupplierControls(projectBusinessRecord(screen, id, session), id, session)
  screen = projectReportRecord(screen, id, session)
  screen = projectTemplateFields(projectTemplateRecord(screen, id, session), id, session)
  screen = projectScheduleForm(projectPreferencesRecord(screen, id, session), id, session, screens)
  screen = projectIntakeRule(screen, id, session)
  screen = projectReceiptSources(projectReceiptIntake(screen, id, session), id, session, screens)
  screen = projectCollectionTags(projectCollectionControls(screen, id, session), id, session)
  screen = projectHomeRecord(screen, id, session, screens)
  screen = projectCashIntegrity(projectCashHandoff(screen, id, session), id, session)
  screen = projectPaymentTask(screen, id, session, source)
  screen = projectSourceEvidence(screen, id, session)
  screen = projectScanRecovery(projectAgentRecord(screen, id, session), id, session)
  screen = projectCreditDocuments(projectTransactionFamily(screen, id, session), id, session)
  return projectTaxDocuments(projectTaxTreatments(screen, id, session), id, session)
}
