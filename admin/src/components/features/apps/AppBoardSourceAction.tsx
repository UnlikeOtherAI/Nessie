import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useRef, useState } from 'react'

import type { AppDetailRecord } from '@nessie/schemas'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { projectBoardName } from '../../../facades/boards/board-name-presentation'
import { useTranslation } from 'react-i18next'
import { useBoardSourceProjects } from '../../../facades/projects/administration'
import { Popover } from '../../overlays/Popover'
import { appText } from '../../../i18n/apps'

type AppBoardSourceActionProps = {
  setupSurface: AppDetailRecord['setupSurface']
}

/** Apps opens the chosen board’s source dialog with this provider selected. */
export const AppBoardSourceAction = ({ setupSurface }: AppBoardSourceActionProps) => {
  const navigate = useOpenRoute()
  const [open, setOpen] = useState(false)
  const { projects, checking, list } = useBoardSourceProjects(open)
  const { t: common } = useTranslation('common')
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
          {projects.length === 0 ? (
            <span className="px-2 py-1.5 text-sm text-[color:var(--tx3)]">
              {checking || list.isPending ? common('loading') : appText('detail.noProjectsYet')}
            </span>
          ) : (
            projects.map((project) => (
              <ProjectBoardChoices key={project.id} project={project} provider={setupSurface.provider}
                onChoose={(path) => { setOpen(false); void navigate(path) }} />
            ))
          )}
        </div>
      </Popover>
    </>
  )
}

const ProjectBoardChoices = ({ project, provider, onChoose }: {
  project: { id: string; name: string }
  provider: string
  onChoose: (path: string) => void
}) => {
  const { t } = useTranslation('projects')
  const { data: boards = [] } = useProjectBoards(project.id)
  return <div className="grid gap-1">
    <span className="px-2 text-xs text-[color:var(--tx3)]">{project.name}</span>
    {boards.map((board) => <button className="admin-button min-h-11" style={{ justifyContent: 'flex-start' }} key={board.id}
      onClick={() => onChoose(
        '/projects/' + project.id + '/boards/' + board.id + '/settings?tab=sources&connect=' + provider,
      )} type="button">{projectBoardName(board, t)}</button>)}
  </div>
}
