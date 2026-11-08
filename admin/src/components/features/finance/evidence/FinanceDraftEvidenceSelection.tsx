import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TaskAttachmentListSchema, TaskDetailRecordSchema, type FinanceDraftEvidenceQuery,
  type FinanceDraftFileMetadata } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { readFinanceDraftEvidence, useFinanceDraftEvidence } from '../../../../facades/finance-drafts/evidence'
import { readTeamContentContext, isCurrentTeamContent, runInTeamContent } from '../../../../lib/team-content-context'
import { financeLeaseValid } from '../../../../facades/finance-clients/model'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import { TicketSearchPicker } from '../../projects/kanban/TicketSearchPicker'
import { FinanceDraftEvidencePicker } from './FinanceDraftEvidencePicker'

/** Human ticket reader chooses the holder. No organisation file inventory or copied bytes. */
export const FinanceDraftEvidenceSelection = ({ onSelect, onClose }: {
  onSelect: (attachmentId: string) => void; onClose: () => void
}) => {
  const { t } = useTranslation('finance'); const api = useApiClient(); const actor = useFinancePageAdmission()
  const [ticketId, setTicketId] = useState<string | null>(null)
  const [sourceKey, setSourceKey] = useState('')
  const [search, setSearch] = useState(''); const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState<10 | 25 | 50 | 100>(25)
  const [choosing, setChoosing] = useState(false); const [failed, setFailed] = useState(false)
  const source = useFinancePageRead(['evidence-ticket', ticketId], async () => {
    const task = TaskDetailRecordSchema.parse(await api.get('/api/tasks/' + ticketId))
    const result = TaskAttachmentListSchema.parse(await api.get('/api/tasks/' + ticketId + '/attachments'))
    if (task.id !== ticketId || task.organizationId !== actor.organizationId
      || result.attachments.some(file => file.taskId !== ticketId)) throw new Error('Evidence source changed')
    return { title: task.title ?? task.purpose ?? t('evidence.chooseTicket'), ids: result.attachments
      .filter(file => !file.removed && (!file.external || file.external.status === 'stored')).map(file => file.id) }
  }, Boolean(ticketId))
  const sources = useMemo(() => {
    if (!source.data || !ticketId) return []
    const { title, ids } = source.data
    return Array.from({ length: Math.ceil(ids.length / 100) }, (_, batch) => ({
      key: String(batch), label: ids.length > 100 ? t('evidence.ticketBatch', { title,
        start: batch * 100 + 1, end: Math.min((batch + 1) * 100, ids.length) }) : title,
      source: { kind: 'ticket' as const, id: ticketId }, ids: ids.slice(batch * 100, (batch + 1) * 100),
    }))
  }, [source.data, t, ticketId])
  const chosen = sources.find(item => item.key === sourceKey) ?? sources[0]
  const request = useMemo<FinanceDraftEvidenceQuery | null>(() => chosen ? { requestId: crypto.randomUUID(),
    source: chosen.source, attachmentIds: chosen.ids, search, page, pageSize } : null,
  [chosen, page, pageSize, search])
  const query = useFinanceDraftEvidence(request)
  useEffect(() => { setChoosing(false); setFailed(false) }, [request?.requestId])
  const current = useRef(request?.requestId); current.current = request?.requestId
  const scope = { organizationId: actor.organizationId!, teamId: actor.teamId!, actorId: actor.principalId! }
  const accept = async (file: FinanceDraftFileMetadata) => {
    if (choosing || !request || !source.canUse() || !query.canUse()) return
    const context = readTeamContentContext(), requestId = request.requestId, startedAt = Date.now()
    const canUse = () => current.current === requestId && source.canUse() && query.canUse()
      && isCurrentTeamContent(context) && financeLeaseValid(startedAt, Date.now(), startedAt)
    setChoosing(true); setFailed(false)
    try {
      const selected = await runInTeamContent(context, () => readFinanceDraftEvidence(api,
        { ...request, requestId: crypto.randomUUID(), attachmentIds: [file.id], page: 0, search: '' }, scope))
      if (!canUse()) return
      if (selected.files.length !== 1 || selected.files[0]?.id !== file.id) throw new Error('Evidence selection unavailable')
      onSelect(file.id)
    } catch { if (canUse()) setFailed(true) }
    finally { if (canUse()) setChoosing(false) }
  }
  if (ticketId && source.data?.ids.length) return <FinanceDraftEvidencePicker open active={source.canUse()}
    sources={sources} sourceKey={chosen?.key ?? ''} request={request} scope={scope} query={query}
    choosing={choosing} selectionFailed={failed} onClose={onClose} onChoose={file => { void accept(file) }}
    onSourceChange={key => { setSourceKey(key); setPage(0); setFailed(false) }}
    onSearchChange={value => { setSearch(value); setPage(0); setFailed(false) }} onPageChange={setPage}
    onPageSizeChange={size => { if ([10, 25, 50, 100].includes(size)) {
      setPageSize(size as typeof pageSize); setPage(0)
    } }} />
  return <Dialog title={t('evidence.title')} open onClose={onClose}>
    <div className="grid gap-4" data-nessie-private>
      <p>{t('evidence.ticketHint')}</p>
      <TicketSearchPicker label={t('evidence.chooseTicket')} emptyLabel={t('evidence.noTickets')} search={{ includeArchived: true }}
        disabled={!actor.enabled} privateContent onPick={ticket => { if (actor.enabled && ticket) {
          setTicketId(ticket.id); setSourceKey(''); setSearch(''); setPage(0); setFailed(false)
        } }}>{t('evidence.chooseTicket')}</TicketSearchPicker>
      {ticketId ? <QueryState query={source} loadingLabel={t('evidence.loading')} errorLabel={t('evidence.error')}
        isEmpty={Boolean(source.data && !source.data.ids.length)} emptyLabel={t('evidence.noTicketFiles')}>
        {() => null}</QueryState> : null}
    </div>
  </Dialog>
}
