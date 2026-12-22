import { TaskCommentsSection } from '../../components/features/projects/kanban/TaskCommentsSection'
import { BoardAccessPill } from '../../components/features/projects/BoardAccessPill'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import type { BoardTaskRecord, TaskPriority } from '@nessie/schemas'
import { BoardListView } from '../../components/features/projects/kanban/BoardListView'
import { Dialog } from '../../components/shared/Dialog'
import { FormField } from '../../components/shared/FormField'
import { FormError } from '../../components/shared/FormActions'
import { Input, Select, Textarea } from '../../components/shared/FormControls'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { SharedTeamAvatars } from '../../components/shared/SharedTeamAvatars'
import { projectBoardColumnName, projectBoardName } from '../../facades/boards/board-name-presentation'
import { useReceivedBoard, useReceivedBoards, type ReceivedBoard, type SharedTicketInput } from '../../facades/boards/sharing'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

export const SharedBoardPage = () => {
  const { t } = useTranslation('projects')
  const { shareId = '' } = useParams()
  const { query, save } = useReceivedBoard(shareId)
  const sourceTeam = useReceivedBoards().data?.find((received) => received.id === shareId)?.sourceTeam
  const navigation = usePhoneNavigation()
  const [opened, setOpened] = useState<string | null>(null)
  const board = query.isError ? undefined : query.data
  const task = board?.tasks.find((item) => item.id === opened)
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        title={board ? projectBoardName(board, t) : t('boardSharing.received')}
        backLabel={t('directory.title')}
        onBack={() => navigation?.back({ fallback: '/projects/directory' })}
        subtitleContent={
          board ? <BoardAccessPill access={board.access} /> : undefined
        }
        titleAside={board && sourceTeam ? <SharedTeamAvatars direction="from" teams={[sourceTeam]} /> : undefined}
      />
      <PageBody>
        <QueryState
          query={query}
          loadingLabel={t('boardSettings.loading')}
          errorLabel={t('boardSharing.unavailable')}
        >
          {() =>
            board && (
              <>
                {board.canCreate && (
                  <button
                    className="admin-button"
                    type="button"
                    onClick={() => {
                      save.reset()
                      setOpened('new')
                    }}
                  >
                    {t('boardView.newTask')}
                  </button>
                )}
                <BoardListView
                  board={board}
                  tasks={board.tasks}
                  epics={[]}
                  filterKey={null}
                  showArchived
                  onOpenTask={(item) => {
                    save.reset()
                    setOpened(item.id)
                  }}
                />
                {board.truncated && <p>{t('boardView.truncated')}</p>}
                {(task || (opened === 'new' && board.canCreate)) && (
                  <TicketEditor
                    key={shareId + opened + (task?.viewerCanEdit ? 'edit' : 'view')}
                    shareId={shareId}
                    board={board}
                    task={task}
                    pending={save.isPending}
                    failed={save.isError}
                    onClose={() => setOpened(null)}
                    onSave={(input) => save.mutate(input, { onSuccess: () => setOpened(null) })}
                  />
                )}
              </>
            )
          }
        </QueryState>
      </PageBody>
    </section>
  )
}

const TicketEditor = ({
  shareId,
  board,
  task,
  pending,
  failed,
  onClose,
  onSave,
}: {
  shareId: string
  board: ReceivedBoard
  task?: BoardTaskRecord
  pending: boolean
  failed: boolean
  onClose: () => void
  onSave: (input: SharedTicketInput) => void
}) => {
  const { t } = useTranslation('projects')
  const [title, setTitle] = useState(task?.title ?? '')
  const [detail, setDetail] = useState(task?.detail ?? '')
  const [columnId, setColumn] = useState<string>(task?.columnId ?? board.columns[0]?.id ?? '')
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'medium')
  const [version] = useState(task?.updatedAt)
  const editable = task ? task.viewerCanEdit : board.canCreate
  return (
    <Dialog open title={task?.title ?? t('boardView.newTask')} description={task?.key ?? undefined} onClose={onClose} dismissDisabled={pending}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (editable)
            onSave({
              title,
              detail,
              priority,
              columnId,
              ...(task && version ? { ticket: { id: task.id, updatedAt: version } } : {}),
            })
        }}
      >
        <FormField label={t('taskDialog.title')}>
          <Input
            value={editable ? title : task?.title ?? ''}
            required
            maxLength={500}
            readOnly={!editable}
            onChange={(e) => setTitle(e.target.value)}
          />
        </FormField>
        {task?.purpose && <p>{task.purpose}</p>}
        <FormField label={t('editDialog.description')}>
          <Textarea
            value={editable ? detail : task?.detail ?? ''}
            maxLength={50000}
            readOnly={!editable}
            onChange={(e) => setDetail(e.target.value)}
          />
        </FormField>
        <FormField label={t('taskFields.column')}>
          <Select value={editable ? columnId : task?.columnId ?? ''} disabled={!editable} onChange={(e) => setColumn(e.target.value)}>
            {board.columns.map((column) => (
              <option key={column.id} value={column.id}>
                {projectBoardColumnName(column, t)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t('taskDialog.priority.label')}>
          <Select
            value={editable ? priority : task?.priority}
            disabled={!editable}
            onChange={(e) => setPriority(e.target.value as TaskPriority)}
          >
            {(['low', 'medium', 'high', 'urgent'] as const).map((p) => (
              <option key={p} value={p}>
                {t(`taskDialog.priority.${p}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormError>{failed ? t('boardSharing.conflict') : undefined}</FormError>
        {editable && (
          <button type="submit" className="admin-button" disabled={pending || !title.trim() || !columnId}>
            {t('comments.save')}
          </button>
        )}
      </form>
      {task && <TaskCommentsSection
        key={task.id} taskId={task.id} shareId={shareId} projectId={null} externalLink={null}
        canComment={board.access !== 'read' && !task.archivedAt} readOnly
      />}
    </Dialog>
  )
}
