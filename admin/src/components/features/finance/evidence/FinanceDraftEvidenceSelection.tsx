import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceDraftEvidenceQuery, FinanceDraftEvidenceSource, FinanceDraftFileMetadata } from '@nessie/schemas'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../../../../facades/finance-page-read'
import { readFinanceDraftEvidence, useFinanceDraftEvidence, readFinanceEvidenceTicket,
  financeEvidencePreviewPath } from '../../../../facades/finance-drafts/evidence'
import { readTeamContentContext, isCurrentTeamContent, runInTeamContent } from '../../../../lib/team-content-context'
import { financeLeaseValid } from '../../../../facades/finance-clients/model'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import { TaskDialog } from '../../projects/kanban/TaskDialog'
import { TicketSearchPicker } from '../../projects/kanban/TicketSearchPicker'
import { useTicketLink } from '../../projects/kanban/useTicketLink'
import { FinanceDraftEvidencePicker } from './FinanceDraftEvidencePicker'
import { FinanceDraftEvidencePreview } from './FinanceDraftEvidencePreview'

/** Human ticket reader chooses the holder. No organisation file inventory or copied bytes. */
export const FinanceDraftEvidenceSelection = ({ onSelect, onClose, canSelect }: {
  onSelect: (attachmentId: string, source: FinanceDraftEvidenceSource, file: FinanceDraftFileMetadata) => void;
  onClose: () => void; canSelect?: (file: FinanceDraftFileMetadata) => boolean;
}) => {
  const { t } = useTranslation('finance'); const api = useApiClient(); const actor = useFinancePageAdmission()
  const navigate = useOpenRoute()
  const [ticketId, setTicketId] = useState<string | null>(null)
  const [sourceKey, setSourceKey] = useState('')
  const [search, setSearch] = useState(''); const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState<10 | 25 | 50 | 100>(25)
  const [choosing, setChoosing] = useState(false); const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState<{ file: FinanceDraftFileMetadata; generation: string } | null>(null)
  const source = useFinancePageRead(['evidence-ticket', ticketId], () =>
    readFinanceEvidenceTicket(api, ticketId!, actor.organizationId!), Boolean(ticketId))
  const [sourceView, setSourceView] = useState<typeof source.data>()
  const ticketLink = useTicketLink(source.data?.task.projectId)
  const label = source.data?.task.title ?? source.data?.task.purpose ?? t('evidence.chooseTicket')
  const sources = useMemo(() => {
    if (!source.data || !ticketId) return []
    const { ids } = source.data
    return Array.from({ length: Math.ceil(ids.length / 100) }, (_, batch) => ({
      key: String(batch), label: ids.length > 100 ? t('evidence.ticketBatch', { title: label,
        start: batch * 100 + 1, end: Math.min((batch + 1) * 100, ids.length) }) : label,
      source: { kind: 'ticket' as const, id: ticketId }, ids: ids.slice(batch * 100, (batch + 1) * 100),
    }))
  }, [label, source.data, t, ticketId])
  const chosen = sources.find(item => item.key === sourceKey) ?? sources[0]
  const request = useMemo<FinanceDraftEvidenceQuery | null>(() => chosen ? { requestId: crypto.randomUUID(),
    source: chosen.source, attachmentIds: chosen.ids, search, page, pageSize } : null,
  [chosen, page, pageSize, search])
  const query = useFinanceDraftEvidence(request)
  const generation = JSON.stringify([actor.identity, request?.requestId])
  const attempt = useRef(0)
  const current = useRef<string | null>(generation); current.current = generation
  useEffect(() => { current.current = generation; return () => { current.current = null } }, [generation])
  useEffect(() => { setChoosing(false); setFailed(false); setPreview(null) }, [generation])
  const scope = { organizationId: actor.organizationId!, teamId: actor.teamId!, actorId: actor.principalId! }
  const active = source.canUse() && query.canUse()
  const currentPreview = active && preview?.generation === generation ? preview.file : null
  const check = async (file: FinanceDraftFileMetadata, link: boolean) => {
    if (choosing || !request || !active || (link && currentPreview?.id !== file.id)) return
    const epoch = ++attempt.current
    const context = readTeamContentContext(), startedAt = Date.now()
    const canUse = () => attempt.current === epoch && current.current === generation
      && source.canUse() && query.canUse()
      && isCurrentTeamContent(context) && financeLeaseValid(startedAt, Date.now(), startedAt)
    setChoosing(true); setFailed(false)
    try {
      const selected = await runInTeamContent(context, () => readFinanceDraftEvidence(api,
        { ...request, requestId: crypto.randomUUID(), attachmentIds: [file.id], page: 0, search: '' }, scope))
      if (!canUse()) return
      if (selected.files.length !== 1 || selected.files[0]?.id !== file.id
        || (link && (selected.files[0].filename !== file.filename || selected.files[0].mime !== file.mime
          || selected.files[0].sizeBytes !== file.sizeBytes))) throw new Error('Evidence selection unavailable')
      if (link) onSelect(file.id, request.source, selected.files[0])
      else setPreview({ file: selected.files[0], generation })
    } catch { if (canUse()) setFailed(true) }
    finally { if (canUse()) setChoosing(false) }
  }
  const closePreview = () => { attempt.current++; setPreview(null); setChoosing(false); setFailed(false) }
  const close = () => { attempt.current++; current.current = null; onClose() }
  const openSource = source.canUse() ? () => {
    if (!source.canUse() || choosing || !ticketId) return
    closePreview()
    if (!source.data?.task.projectId) { setSourceView(source.data); return }
    const target = ticketLink(ticketId)
    close(); void navigate(target.to, { state: target.state })
  } : undefined
  if (sourceView && sourceView === source.data && source.canUse()) return <TaskDialog open task={sourceView.task}
    onClose={() => setSourceView(undefined)} boardId={sourceView.task.boardPlacement?.boardId}
    projectId={sourceView.task.projectId ?? undefined}
      taskColumnId={sourceView.task.boardPlacement?.columnId} />
  if (ticketId && source.data?.ids.length) return <>
    <FinanceDraftEvidencePicker open active={source.canUse()} sources={sources} sourceKey={chosen?.key ?? ''}
      request={request} scope={scope} query={query} choosing={choosing} selectionFailed={failed} onClose={close}
      onPreview={file => { void check(file, false) }} onOpenSource={openSource}
      onSourceChange={key => { setSourceKey(key); setPage(0); setFailed(false) }}
      onSearchChange={value => { setSearch(value); setPage(0); setFailed(false) }} onPageChange={setPage}
      onPageSizeChange={size => { if ([10, 25, 50, 100].includes(size)) {
        setPageSize(size as typeof pageSize); setPage(0)
      } }} />
    {currentPreview && request ? <FinanceDraftEvidencePreview key={generation + currentPreview.id}
      file={currentPreview} path={financeEvidencePreviewPath(request.source, currentPreview.id)} label={label}
      choosing={choosing} failed={failed} onClose={closePreview}
      onLink={!canSelect || canSelect(currentPreview) ? () => { void check(currentPreview, true) } : undefined}
      onOpenSource={openSource} /> : null}
  </>
  return <Dialog title={t('evidence.title')} open onClose={close}>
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
