import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useRef, useState } from 'react'

import type { AppDetailRecord } from '@nessie/schemas'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { projectBoardName } from '../../../facades/boards/board-name-presentation'
import { useTranslation } from 'react-i18next'
import { useBoardSourceProjects } from '../../../facades/projects/administration'
import { Popover } from '../../overlays/Popover'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { appText } from '../../../i18n/apps'

type AppBoardSourceActionProps = {
  setupSurface: AppDetailRecord['setupSurface']
}

/** Apps opens the chosen board’s source dialog with this provider selected. */
export const AppBoardSourceAction = ({ setupSurface }: AppBoardSourceActionProps) => {
  const navigate = useOpenRoute()
  const [open, setOpen] = useState(false)
  const { projects, checking, list, failedMemberships } = useBoardSourceProjects(open)
  const { t: common } = useTranslation('common')
  const { t } = useTranslation('projects')
  const triggerRef = useRef<HTMLButtonElement>(null)

  if (!setupSurface) return null

  return (
    <>
      <button
        ref={triggerRef}
        aria-expanded={open}
        className="admin-button admin-button-secondary"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        {setupSurface.label}
      </button>
      <Popover
        anchorRef={triggerRef}
        className="rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={setupSurface.label}
        onClose={() => setOpen(false)}
        open={open}
        role="menu"
      >
        <div className="grid max-h-96 min-w-56 gap-1 overflow-y-auto p-1">
          {list.isError && <PickerReadFailure message={t('directory.error')} queries={[list]} />}
          {failedMemberships.length > 0 && (
            <PickerReadFailure message={common('forms.accessUnavailable')} queries={failedMemberships} />
          )}
          {!list.isError && !failedMemberships.length && !projects.length && (
            <span className="px-2 py-1.5 text-sm text-[color:var(--tx3)]">
              {checking || list.isPending ? common('loading') : appText('detail.noProjectsYet')}
            </span>
          )}
          {projects.map((project) => (
            <ProjectBoardChoices key={project.id} project={project} provider={setupSurface.provider}
              onChoose={(path) => { setOpen(false); void navigate(path) }} />
          ))}
        </div>
      </Popover>
    </>
  )
}

const PickerReadFailure = ({ message, queries }: {
  message: string
  queries: Array<{ isFetching: boolean; refetch: () => unknown }>
}) => {
  const { t: common } = useTranslation('common')
  return (
    <Notice className="flex max-w-xs flex-wrap items-center justify-between gap-2" role="alert" tone="danger">
      {message}
      <Button disabled={queries.some(query => query.isFetching)}
        onClick={() => queries.forEach(query => { void query.refetch() })}>
        {common('retry')}
      </Button>
    </Notice>
  )
}

const ProjectBoardChoices = ({ project, provider, onChoose }: {
  project: { id: string; name: string }
  provider: string
  onChoose: (path: string) => void
}) => {
  const { t } = useTranslation('projects')
  const boards = useProjectBoards(project.id)
  return <div className="grid gap-1">
    <span className="px-2 text-xs text-[color:var(--tx3)]">{project.name}</span>
    {boards.isPending && <span className="px-2 text-sm text-[color:var(--tx3)]">{t('boardDirectory.loading')}</span>}
    {boards.isError && <PickerReadFailure message={t('boardDirectory.error')} queries={[boards]} />}
    {boards.isSuccess && boards.data.map((board) => (
      <button className="admin-button min-h-11" style={{ justifyContent: 'flex-start' }} key={board.id}
        onClick={() => onChoose(
          '/projects/' + project.id + '/boards/' + board.id + '/settings?tab=sources&connect=' + provider,
        )} type="button">{projectBoardName(board, t)}</button>
    ))}
  </div>
}
