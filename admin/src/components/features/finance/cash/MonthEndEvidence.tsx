import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageAdmission } from '../../../../facades/finance-page-read'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../../../lib/team-content-context'
import { FinanceDraftEvidenceSelection } from '../evidence/FinanceDraftEvidenceSelection'

const receipt = z.object({ organizationId: z.string().uuid(), teamId: z.string().uuid(),
  month: z.string(), attachmentId: z.string().uuid() }).strict()

export function MonthEndEvidence({ month, canUse }: { month: string; canUse: () => boolean }) {
  const { t } = useTranslation('finance')
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  const [selecting, setSelecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState('')
  const link = async (attachmentId: string, ticketId: string, filename: string) => {
    if (!canUse() || busy) return
    const context = readTeamContentContext()
    setSelecting(false)
    setSaved('')
    setFailed(false)
    setBusy(true)
    try {
      await runInAdmittedTeamContent(context, async () => {
        const row = receipt.parse(await api.post('/api/finance/cash/reports/month-end/' + month + '/evidence',
          { attachmentId, ticketId }))
        if (row.month !== month || row.attachmentId !== attachmentId || row.teamId !== scope.teamId
          || row.organizationId !== scope.organizationId || !canUse()) throw new Error('Evidence unavailable')
      })
      setSaved(filename)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return <div className="grid justify-items-start gap-2">
    <button type="button" className="admin-button admin-button-secondary" disabled={busy}
      onClick={() => { if (canUse()) setSelecting(true) }}>{t('cashReports.linkPeriodEvidence')}</button>
    {saved && <p role="status">{t('cashReports.periodEvidenceSaved', { filename: saved })}</p>}
    {failed && <p role="alert">{t('evidence.selectionFailed')}</p>}
    {selecting && <FinanceDraftEvidenceSelection onClose={() => setSelecting(false)}
      onSelect={(id, source, file) => { if (source.kind === 'ticket') void link(id, source.id, file.filename) }} />}
  </div>
}
