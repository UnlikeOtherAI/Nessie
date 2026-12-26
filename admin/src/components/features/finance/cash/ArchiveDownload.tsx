import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { isCurrentTeamContent, readTeamContentContext, runInAdmittedTeamContent,
  type TeamContentContext } from '../../../../lib/team-content-context'
import { useFinanceBookPath } from '../../../../facades/finance-entities/book-scope'
import { archiveErrorKey, saveMonthlyArchive } from '../../../../facades/finance-cash-reports/package-download'
import { PayrollIdentityConfirmation } from '../employee/PayrollIdentityConfirmation'

type Download = {
  path: string; filename: string; label: string; primary?: boolean; canUse: () => boolean; onSaved?: () => void
}

export function ArchiveDownload(props: Download) {
  const context = readTeamContentContext()
  const path = useFinanceBookPath()(props.path)
  return <DownloadAction key={context.generation + path} {...props} path={path} context={context} />
}

function DownloadAction({ path, filename, label, primary, canUse, onSaved, context }:
  Download & { context: TeamContentContext }) {
  const { t } = useTranslation('finance')
  const readToken = useOptionalAuthSession()?.readCurrentToken
  const currentAccess = useRef(canUse)
  useEffect(() => { currentAccess.current = canUse }, [canUse])
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [busy, setBusy] = useState(false)
  const [split, setSplit] = useState(false)
  const [error, setError] = useState('')
  const admitted = () => mounted.current && isCurrentTeamContent(context) && currentAccess.current()
  const save = async () => {
    if (busy || !admitted()) return
    setBusy(true)
    setError('')
    setSplit(false)
    try {
      await runInAdmittedTeamContent(context, () => saveMonthlyArchive(path, filename, readToken?.() ?? null,
        context, admitted, () => setSplit(true)))
      if (admitted()) onSaved?.()
    } catch (cause) {
      if (admitted()) setError(archiveErrorKey(cause))
    } finally { setBusy(false) }
  }
  return <div className="grid justify-items-start gap-1">
    <button type="button" className={'admin-button ' + (primary ? 'admin-button-primary' : 'admin-button-secondary')}
      disabled={busy} onClick={() => { void save() }}>{label}</button>
    {split && <p role="status">{t('cashReports.packageVolumes')}</p>}
    {error === 'cashReports.confirmPayrollDownload'
      ? <PayrollIdentityConfirmation canUse={admitted} help={t(error)} onVerified={() => { void save() }} />
      : error && <p role="alert">{t(error)}</p>}
  </div>
}
