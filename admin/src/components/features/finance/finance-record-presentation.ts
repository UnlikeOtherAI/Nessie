import { projectReceiptRecord } from './receipt-record'
import { projectLedgerRecord } from './ledger-record'
import { projectBusinessRecord } from './business-record'
import { projectReportRecord } from './report-record'
import { projectScheduleForm } from './schedule-form'
import type { FinanceSession } from './finance-records'
import type { MockScreen } from './mock-types'

export const projectFinanceRecords = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  let screen = projectReceiptRecord(source, id, session)
  screen = projectLedgerRecord(screen, id, session)
  screen = projectBusinessRecord(screen, id, session)
  screen = projectReportRecord(screen, id, session)
  return projectScheduleForm(screen, id, session)
}
