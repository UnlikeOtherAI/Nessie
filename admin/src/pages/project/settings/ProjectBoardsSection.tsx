import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { BoardCreateDialog } from '../../../components/features/projects/kanban/BoardCreateDialog'
import { BoardIcon } from '../../../components/shared/BoardIcon'
import { projectBoardName } from '../../../facades/boards/board-name-presentation'
import { DataTable } from '../../../components/shared/DataTable'
import { EmptyState } from '../../../components/shared/EmptyState'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { useProjectBoards, type BoardRecord } from '../../../facades/boards/hooks'
import { useConsumedIntent } from '../../../navigation/intent'
import { TabBar } from '../../../components/primitives/TabBar'
import { useTabParam } from '../../../navigation/useTabParam'
import { prewarmRowHandlers, usePrewarm } from '../../../navigation/prewarm'

const boardPath = (projectId: string, board: BoardRecord): string =>
  board.isDefault
    ? `/projects/${projectId}/board`
    : `/projects/${projectId}/board?board=${encodeURIComponent(board.id)}`

const boardSettingsPath = (projectId: string, boardId: string): string =>
  `/projects/${projectId}/boards/${boardId}/settings`

type ProjectBoardsSectionProps = {
  canModify: boolean
  projectId: string
}

/**
 * Settings › Boards: every board of the project, each with the way to open it
 * and to its own settings page (General, Columns, Watchers, Labels — unchanged
 * and still at `/projects/:id/boards/:boardId/settings`). This is the board
 * directory that used to be a route of its own; it lives beside the project's
 * other configuration now, and the board's Configure menu lands here.
 *
 * `?create=board` is the one-shot instruction those doorways carry: it opens
 * the create dialog and leaves the address (`useConsumedIntent`).
 */
export const ProjectBoardsSection = ({ canModify, projectId }: ProjectBoardsSectionProps) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const prewarm = usePrewarm()
  const [status, setStatus] = useTabParam('boardStatus', ['active', 'archived'] as const, 'active')
  const createIntent = useConsumedIntent('create')
  const [createOpen, setCreateOpen] = useState(false)
  // The directory tab changes the rows, but New board always copies from active boards.
  const activeBoards = useProjectBoards(status === 'active' || createOpen ? projectId : undefined)
  const archivedBoards = useProjectBoards(status === 'archived' ? projectId : undefined, true)
  const boardsQuery = status === 'archived' ? archivedBoards : activeBoards
  const boards = boardsQuery.data ?? []

  useEffect(() => {
    if (createIntent.value === 'board' && canModify) setCreateOpen(true)
  }, [canModify, createIntent.serial, createIntent.value])

  // A failed create can be the first sign the server revoked the role after
  // this page's membership read: never leave a now-forbidden dialog open.
  useEffect(() => {
    if (!canModify) setCreateOpen(false)
  }, [canModify])

  // A finger gets the 44px target the header action it replaces had.
  const newBoard = (
    <button
      className="admin-button admin-button-primary pointer-coarse:min-h-11"
      disabled={!canModify}
      onClick={() => setCreateOpen(true)}
      type="button"
    >
      {t('boardDirectory.new')}
    </button>
  )

  const emptyDirectory = status === 'archived' ? (
    <EmptyState>{t('boardDirectory.emptyArchived')}</EmptyState>
  ) : (
    <EmptyState action={newBoard} title={t('boardDirectory.empty')}>
      {t('boardDirectory.emptyDescription')}
    </EmptyState>
  )

  return (
    <Section
      actions={status === 'archived' || boards.length > 0 ? newBoard : undefined}
      description={t('projectSettings.boardsDescription')}
      title={t('boardDirectory.title')}
    >
      <TabBar
        ariaLabel={t('boardRemoval.boardStatus')}
        items={[
          { value: 'active', label: t('boardRemoval.activeBoards') },
          { value: 'archived', label: t('boardRemoval.archivedBoards') },
        ]}
        onChange={setStatus} value={status} role="tablist" size="sm"
      />
      <QueryState errorLabel={t('boardDirectory.error')} loadingLabel={t('boardDirectory.loading')} query={boardsQuery}>
        {() => boards.length === 0 ? emptyDirectory : (
          <DataTable
            columns={[
              {
                header: t('boardDirectory.board'),
                key: 'name',
                render: (board) => (
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2 font-medium">
                      <BoardIcon iconEmoji={board.iconEmoji} size="md" />
                      <span className="break-words">{projectBoardName(board, t)}</span>
                    </span>
                    <span className="text-xs text-[color:var(--tx3)]">
                      {board.isDefault ? t('boardDirectory.default') : t('boardDirectory.notDefault')} · {t('boardDirectory.columnCount', { count: board.columns.length })}
                    </span>
                  </span>
                ),
              },
              {
                header: t('boardDirectory.actions'),
                key: 'actions',
                render: (board) => (
                  <span className="inline-flex flex-col items-start gap-0.5">
                    <Link
                      className="admin-link inline-flex min-h-11 items-center"
                      to={board.archivedAt ? boardSettingsPath(projectId, board.id) : boardPath(projectId, board)}
                      {...prewarmRowHandlers(prewarm, boardPath(projectId, board))}
                    >
                      {t('boardDirectory.open')}
                    </Link>
                    <Link
                      className="admin-link inline-flex min-h-11 items-center"
                      to={boardSettingsPath(projectId, board.id)}
                      {...prewarmRowHandlers(prewarm, boardSettingsPath(projectId, board.id))}
                    >
                      {t('boardDirectory.settings')}
                    </Link>
                  </span>
                ),
                width: '7rem',
              },
            ]}
            expandable
            label={t('boardDirectory.tableLabel')}
            layout="fixed"
            rowKey={(board) => board.id}
            rows={boards}
          />
        )}
      </QueryState>
      <BoardCreateDialog
        boards={activeBoards.data ?? []}
        onClose={() => setCreateOpen(false)}
        // A new board opens as a board, ready for its first ticket; its
        // settings stay one press away in the Configure menu.
        onCreated={(board) => void navigate(boardPath(projectId, board))}
        open={createOpen}
        projectId={projectId}
      />
    </Section>
  )
}
