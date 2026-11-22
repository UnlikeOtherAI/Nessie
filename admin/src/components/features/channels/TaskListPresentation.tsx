import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readTaskListPresentation, TASK_LIST_PRESENTATION_PAGE_SIZE as PAGE_SIZE } from '@nessie/schemas'
import { type TaskRecord, useListedTasks } from '../../../facades/tasks/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { useTicketWorkThreadGate } from '../../../facades/ticket-work/hooks'
import { scopedContentStorageKey } from '../../../lib/team-content-context'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { useTranscriptRowRetention, useTranscriptRowState } from '../../primitives/transcript-row-state'
import { TaskLineButton } from '../projects/kanban/KanbanCard'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { TicketDialogOverChat } from './TicketDialogOverChat'
import { TicketPriorityControl } from './TicketPriorityControl'
import { TicketReferenceAction, type TicketMessagePlace } from './TicketReferenceAction'
import { compareTicketRows, readShortlist } from './task-list-comparison'

type Props = TicketMessagePlace & { metadata: Record<string, unknown> | undefined }
export const TaskListPresentation = ({ metadata, ...place }: Props) => {
  const list = readTaskListPresentation(metadata)
  const context = useTeamContentContext()
  if (!list) return null
  const storageKey = !place.projectedReceipt && place.messageId
    ? scopedContentStorageKey(`ticket-shortlist:${place.messageId}`, context) : null
  return <TicketList key={storageKey ?? place.messageId ?? list.taskIds.join(',')} taskIds={list.taskIds}
    storageKey={storageKey ?? null} place={place} />
}

const TicketList = ({ taskIds, storageKey, place }: {
  taskIds: string[]; storageKey: string | null; place: TicketMessagePlace
}) => {
  const { t, i18n } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { t: project } = useTranslation('projects')
  const [savedIds, setSavedIds] = useState<string[]>(() => {
    try { return readShortlist(storageKey && window.localStorage.getItem(storageKey), taskIds) } catch { return [] }
  })
  const [comparing, setComparing] = useTranscriptRowState('ticket-list:compare', savedIds.length > 0)
  const [filter, setFilter] = useTranscriptRowState('ticket-list:filter', '')
  const [sort, setSort] = useTranscriptRowState<'original' | 'priority' | 'title'>('ticket-list:sort', 'original')
  const [onlyShortlist, setOnlyShortlist] = useTranscriptRowState('ticket-list:only-shortlist', false)
  const [requestedPage, setPage] = useTranscriptRowState('task-list:page', 0)
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  useTranscriptRowRetention(openTaskId !== null)
  const sourcePage = Math.min(requestedPage, Math.ceil(taskIds.length / PAGE_SIZE) - 1)
  const ids = comparing ? taskIds : taskIds.slice(sourcePage * PAGE_SIZE, (sourcePage + 1) * PAGE_SIZE)
  const query = useListedTasks(ids)
  const canSend = Boolean(place.messageId && !place.readOnly && !place.projectedReceipt)
  const gate = useTicketWorkThreadGate(place.threadId, canSend)
  const canSendReference = gate.isSuccess && (gate.data === null || gate.data.viewerCanPost && gate.data.messageOutcome === 'wakes')
  const { data: projects = [] } = useProjects()
  const byId = new Map<string, TaskRecord>((query.data ?? []).map(task => [task.id, task]))
  const records = ids.flatMap(id => byId.get(id) ?? [])
  const selected = records.filter(task => savedIds.includes(task.id))
  const filtered = comparing
    ? compareTicketRows(records, filter, sort, savedIds, onlyShortlist, i18n.language) : records
  const pageCount = Math.max(1, Math.ceil((comparing ? filtered.length : taskIds.length) / PAGE_SIZE))
  const page = Math.min(requestedPage, pageCount - 1)
  const rows = comparing ? filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) : records
  const hidden = query.isSuccess ? ids.length - records.length : 0
  const projectIds = new Set(records.map(task => task.projectId))
  const projectName = projectIds.size === 1 ? projects.find(p => projectIds.has(p.id))?.name : null
  const toggle = (id: string) => {
    const next = savedIds.includes(id) ? savedIds.filter(other => other !== id) : [...savedIds, id]
    setSavedIds(next)
    try {
      if (storageKey) window.localStorage.setItem(storageKey, JSON.stringify(next))
    } catch { /* Keep this session's selection. */ }
  }
  const refresh = () => { void query.refetch() }
  const refreshReference = () => { refresh(); void gate.refetch() }
  return <ChatCardShell className="grid grid-cols-1 gap-2" testId="task-list-card">
    <div className="flex flex-wrap items-center gap-2 px-1">
      <strong className="min-w-0 truncate text-sm">{projectName ?? t('taskList.title')}</strong>
      <span className="text-xs">{t('taskList.count', { count: taskIds.length })}</span>
      {taskIds.length > 1 && <button type="button" className="admin-button admin-button-secondary"
        aria-pressed={comparing} onClick={() => { setComparing(!comparing); setPage(0) }}>
        {t('ticketTriage.compareTickets')}
      </button>}
    </div>
    {comparing && <div className="flex flex-wrap items-center gap-2">
      <input className="min-h-11 min-w-0 max-w-full" type="search" aria-label={t('ticketTriage.filter')}
        placeholder={t('ticketTriage.filter')} value={filter} onChange={e => { setFilter(e.target.value); setPage(0) }} />
      <select className="min-h-11" aria-label={t('ticketTriage.sort')} value={sort}
        onChange={e => { setSort(e.target.value as typeof sort); setPage(0) }}>
        <option value="original">{t('ticketTriage.original')}</option>
        <option value="priority">{project('taskDialog.priority.label')}</option>
        <option value="title">{t('ticketTriage.byTitle')}</option>
      </select>
      <label className="flex min-h-11 items-center gap-1">
        <input type="checkbox" checked={onlyShortlist} onChange={e => { setOnlyShortlist(e.target.checked); setPage(0) }} />
        {t('ticketTriage.onlySelected')}
      </label>
    </div>}
    {query.isPending ? <div aria-busy="true" className="grid gap-1">
      {ids.slice(0, PAGE_SIZE).map(id => <SkeletonBlock key={id} className="h-11 w-full rounded-lg" />)}
    </div> : query.isError ? <div role="alert" className="text-xs">
      {t('taskList.loadFailed')} <button className="underline" onClick={refresh} type="button">{common('retry')}</button>
    </div> : <>
      {comparing && !rows.length && <p role="status" className="text-sm">{t('ticketTriage.noMatches')}</p>}
      <ul className="grid list-none gap-2 p-0">
        {rows.map(task => <li key={task.id} className="grid min-w-0 gap-1 border-b border-[color:var(--sep)] pb-2">
          <div className="flex min-w-0 items-center gap-1">
            {comparing && <label className="grid min-h-11 min-w-11 place-items-center">
              <input type="checkbox" checked={savedIds.includes(task.id)} onChange={() => toggle(task.id)}
                aria-label={t('ticketTriage.select', { title: task.title ?? task.purpose ?? project('task.untitled') })} />
            </label>}
            <div className="min-w-0 flex-1"><TaskLineButton onOpen={opened => setOpenTaskId(opened.id)} task={task} /></div>
          </div>
          {(comparing || taskIds.length === 1) && <div className="flex flex-wrap items-center gap-2 px-1">
            {comparing && <span className="min-w-24 text-xs">{project(`task.status.${task.status}`)}</span>}
            {task.viewerCanSetPriority && !place.projectedReceipt
              ? <TicketPriorityControl task={task} refresh={refresh} />
              : <span className="text-xs">{project('taskDialog.priority.named', { priority: project(`taskDialog.priority.${task.priority}`) })}</span>}
            {canSendReference && <TicketReferenceAction action="explain" tasks={[task]} place={place} refresh={refreshReference} />}
          </div>}
        </li>)}
      </ul>
      {comparing && selected.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs">{t('ticketTriage.selected', { count: selected.length })}</span>
        {canSendReference && <TicketReferenceAction action="send" tasks={selected} place={place} refresh={refreshReference} />}
        {canSendReference && selected.length > 1 && <TicketReferenceAction action="compare" tasks={selected} place={place} refresh={refreshReference} />}
      </div>}
    </>}
    {hidden > 0 && <p className="text-xs">{t('taskList.hidden', { count: hidden })}</p>}
    {openTaskId && <TicketDialogOverChat readOnly={place.projectedReceipt}
      onClose={() => setOpenTaskId(null)} taskId={openTaskId} />}
    {pageCount > 1 && <div className="flex items-center gap-2">
      <button aria-label={common('pagination.previousPage')} className="admin-button admin-button-secondary"
        disabled={!page} onClick={() => setPage(page - 1)} type="button">{common('pagination.previous')}</button>
      <span aria-live="polite" className="text-xs tabular-nums">{common('pagination.pageOf', { page: page + 1, total: pageCount })}</span>
      <button aria-label={common('pagination.nextPage')} className="admin-button admin-button-secondary"
        disabled={page >= pageCount - 1} onClick={() => setPage(page + 1)} type="button">{common('pagination.next')}</button>
    </div>}
  </ChatCardShell>
}
