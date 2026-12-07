import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../../../lib/team-content-context'
import { archiveErrorKey, saveMonthlyArchive } from '../../../../facades/finance-cash-reports/package-download'
import { payrollApi } from '../../../../facades/finance-payroll/api'

export function PayrollWorkingPapers({ selection, canUse }: {
  selection: { runId: string } | { month: string }; canUse: () => boolean
}) {
  const { t } = useTranslation('finance')
  const token = useOptionalAuthSession()?.readCurrentToken
  const [busy, setBusy] = useState(false)
  const [split, setSplit] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    if (busy || !canUse()) return
    setBusy(true)
    setError('')
    setSplit(false)
    const context = readTeamContentContext()
    const [kind, id] = 'month' in selection ? ['months', selection.month] : ['periods', selection.runId]
    try {
      await runInAdmittedTeamContent(context, () => saveMonthlyArchive(payrollApi + '/' + kind + '/' + id +
        '/working-papers', 'payroll-' + id + '.zip', token?.() ?? null, context, canUse, () => setSplit(true)))
    } catch (cause) { setError(archiveErrorKey(cause)) } finally { setBusy(false) }
  }
  return <div className="grid justify-items-start gap-1">
    <button type="button" className="admin-button admin-button-secondary" disabled={busy}
      onClick={() => { void save() }}>{t('cashReports.payrollPapers')}</button>
    {split && <p role="status">{t('cashReports.packageVolumes')}</p>}
    {error && <p role="alert">{t(error)}</p>}
  </div>
}
