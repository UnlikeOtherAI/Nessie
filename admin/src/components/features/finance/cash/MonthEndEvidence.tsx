import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { readTeamContentContext, runInAdmittedTeamContent } from '../../../../lib/team-content-context'
import { readFinanceEvidenceTicket } from '../../../../facades/finance-drafts/evidence'
import { TicketSearchPicker } from '../../projects/kanban/TicketSearchPicker'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

const receipt = z.object({ organizationId: z.string().uuid(), teamId: z.string().uuid(),
  month: z.string(), attachmentId: z.string().uuid() }).strict()

export function MonthEndEvidence({ month, canUse }: { month: string; canUse: () => boolean }) {
  const { t } = useTranslation('finance')
  const api = useApiClient()
  const scope = useFinancePageAdmission()
  const [selecting, setSelecting] = useState(false)
  const [ticketId, setTicketId] = useState('')
  const [attachmentId, setAttachmentId] = useState('')
  const ticket = useFinancePageRead(['period-evidence-ticket', ticketId], () =>
    readFinanceEvidenceTicket(api, ticketId, scope.organizationId!), selecting && Boolean(ticketId))
  const selected = ticket.data?.files.find(file => file.id === attachmentId)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState('')
  const link = async () => {
    if (!canUse() || !selected || !ticket.canUse() || busy) return
    const filename = selected.filename
    const context = readTeamContentContext()
    setSelecting(false)
    setSaved('')
    setFailed(false)
    setBusy(true)
    try {
      await runInAdmittedTeamContent(context, async () => {
        const row = receipt.parse(await api.post('/api/v1/finance/cash/reports/month-end/' + month + '/evidence',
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
      onClick={() => { if (canUse()) { setSelecting(!selecting); setTicketId(''); setAttachmentId('') } }}>{t('cashReports.linkPeriodEvidence')}</button>
    {saved && <p role="status">{t('cashReports.periodEvidenceSaved', { filename: saved })}</p>}
    {failed && <p role="alert">{t('evidence.selectionFailed')}</p>}
    {selecting && <>
      <TicketSearchPicker label={t('evidence.chooseTicket')} emptyLabel={t('evidence.noTickets')}
        search={{ includeArchived: true }} privateContent onPick={choice => {
          setTicketId(choice?.id ?? ''); setAttachmentId('')
        }}>{ticket.data?.task.title ?? t('evidence.chooseTicket')}</TicketSearchPicker>
      {ticket.isError && <p role="alert">{t('evidence.error')}</p>}
      {ticketId && ticket.isLoading && <p role="status">{t('evidence.loading')}</p>}
      {ticket.data && (ticket.data.files.length ? <>
        <FormField label={t('cash.original')}>
          <Select value={attachmentId} onChange={event => setAttachmentId(event.target.value)}>
            <option value="">{t('cash.choose')}</option>
            {ticket.data.files.map(file => <option key={file.id} value={file.id}>{file.filename}</option>)}
          </Select>
        </FormField>
        <button type="button" className="admin-button admin-button-primary" disabled={!selected}
          onClick={() => { void link() }}>{t('evidence.linkFile')}</button>
      </> : <p>{t('evidence.noTicketFiles')}</p>)}
    </>}
  </div>
}
