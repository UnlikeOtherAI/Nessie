import { useTranslation } from 'react-i18next'
import { payrollApi } from '../../../../facades/finance-payroll/api'
import { ArchiveDownload } from '../cash/ArchiveDownload'

export function PayrollWorkingPapers({ selection, canUse, onSaved }: {
  selection: { runId: string } | { month: string }; canUse: () => boolean; onSaved?: () => void
}) {
  const { t } = useTranslation('finance')
  const run = 'runId' in selection
  const id = run ? selection.runId : selection.month
  const base = payrollApi + (run ? '/periods/' : '/months/') + id
  const filename = 'payroll-' + id
  return <div className="flex flex-wrap items-start gap-2">
    {run && <ArchiveDownload path={base + '/working-paper.csv'} filename={filename + '.csv'}
      label={t('cashReports.payrollForAccountant')} canUse={canUse} onSaved={onSaved} />}
    <ArchiveDownload path={base + '/working-papers'} filename={filename + '.zip'}
      label={t(run ? 'cashReports.runZip' : 'cashReports.payrollPapers')} canUse={canUse} onSaved={onSaved} />
  </div>
}
