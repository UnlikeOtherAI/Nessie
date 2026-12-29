import { TaskRecordSchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { BoardEpicsProvider } from '../../../components/features/projects/kanban/board-epics'
import { KanbanBoard } from '../../../components/features/projects/kanban/KanbanBoard'
import { TaskDescriptionField } from '../../../components/features/projects/kanban/TaskDescriptionField'
import { TaskCommentsSection } from '../../../components/features/projects/kanban/TaskCommentsSection'
import { TaskAttachmentsSection } from '../../../components/features/projects/kanban/TaskAttachmentsSection'
import { TaskChecklistTab } from '../../../components/features/projects/kanban/TaskChecklistTab'
import { TaskEvalsSection } from '../../../components/features/projects/kanban/TaskEvalsSection'
import { Dialog } from '../../../components/shared/Dialog'
import { QueryState } from '../../../components/shared/QueryState'
import { useBoardTasks, type BoardRecord } from '../../../facades/boards/hooks'
import { usePresentedTask } from '../../../facades/tasks/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { BoardRemovalSection } from './BoardRemovalSection'

/** The existing board renderer, frozen, reached from Settings → Archived boards. */
export const ArchivedBoardSection = ({ board, boards, canModify, projectId }: {
  board: BoardRecord
  boards: BoardRecord[]
  canModify: boolean
  projectId: string
}) => {
  const { t } = useTranslation('projects')
  const tasks = useBoardTasks(projectId, board.id)
  const location = useLocation()
  const navigate = useOpenRoute()
  const requested = new URLSearchParams(location.search).get('task')
  const parsed = TaskRecordSchema.shape.id.safeParse(requested)
  const id = parsed.success ? parsed.data : undefined
  const listed = tasks.isSuccess ? tasks.data.tasks.find((task) => task.id === id) : undefined
  // A board filter or read cap may omit a readable ticket. Its own entitled
  // read must still name this exact project and board before opening here.
  const detail = usePresentedTask(tasks.isSuccess && !listed ? id : undefined)
  const selected = listed ?? (detail.isSuccess && !detail.isFetching && detail.data.id === id
    && detail.data.projectId === projectId && detail.data.boardPlacement?.boardId === board.id
    ? detail.data : null)
  const select = (next: string | null) => {
    const params = new URLSearchParams(location.search)
    if (next) params.set('task', next)
    else params.delete('task')
    void navigate({ pathname: location.pathname, search: params.toString() }, { replace: true, state: location.state })
  }
  return (
    <>
      <p className="text-sm text-[color:var(--tx2)]">{t('boardRemoval.archivedNotice')}</p>
      <QueryState query={tasks} loadingLabel={t('board.loadingTasks')} errorLabel={t('board.tasksError')}>
        {() => (
          <div className="h-[65vh] min-h-80">
            <BoardEpicsProvider epics={tasks.data?.epics ?? []}>
              <KanbanBoard
                boardId={board.id}
                columns={board.columns}
                tasks={tasks.data?.tasks ?? []} showProject={false} projectNameById={{}}
                onMoveTask={() => undefined}
                onOpenTask={({ id }) => select(id)}
                showArchived readOnly
              />
            </BoardEpicsProvider>
          </div>
        )}
      </QueryState>
      {canModify ? <BoardRemovalSection board={board} boards={boards} projectId={projectId} /> : null}
      <Dialog
        open={Boolean(requested && tasks.isSuccess)} onClose={() => select(null)} size="xl"
        title={selected?.title ?? t('boardRemoval.archivedBoards')}
      >
        {selected ? <div className="grid gap-5" key={selected.id}>
          {selected.purpose ? <p className="whitespace-pre-wrap text-sm">{selected.purpose}</p> : null}
          <TaskDescriptionField canEdit={false} createMode={false} onChange={() => undefined} taskId={selected.id} value={selected.detail ?? ''} />
          <TaskEvalsSection canEdit={false} projectId={projectId} taskId={selected.id} />
          <TaskChecklistTab readOnly taskId={selected.id} />
          <TaskAttachmentsSection canEdit={false} taskId={selected.id} />
          <TaskCommentsSection
            canComment={false} readOnly externalLink={selected.externalLink}
            projectId={projectId} taskId={selected.id}
          />
        </div> : (
          <QueryState
            query={{ isLoading: detail.isFetching, isError: detail.isError, refetch: detail.refetch }}
            loadingLabel={t('board.loadingTasks')}
            errorLabel={t('boardView.ticketLoadFailed')}
          >
            {() => <p role="alert">{t('boardView.ticketUnavailable')}</p>}
          </QueryState>
        )}
      </Dialog>
    </>
  )
}
