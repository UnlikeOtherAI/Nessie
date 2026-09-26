import { faUsers } from '@fortawesome/free-solid-svg-icons'
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectRecord } from '../../../lib/api-client'
import { useCanModifyProject } from '../../../facades/projects/administration'
import { ProjectMembersDialog } from '../../shared/ProjectMembersDialog'
import { ScreenHeader } from '../../shared/ScreenHeader'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

type ProjectPageHeaderProps = {
  /**
   * A function when the screen wants the Members doorway somewhere of its own
   * — the board puts it in Configure rather than spending a header slot on it
   * — and pairs that with `membersAction={false}`. The dialog stays here
   * either way, so every project route opens the same one.
   */
  actions?: PageHeaderAction[] | ((openMembers: () => void) => PageHeaderAction[])
  /** Whether this header draws its own Members action. */
  membersAction?: boolean
  backLabel?: string
  onBack?: () => void
  project: ProjectRecord | undefined
  // What of the project is on screen — the board's name, when the project has
  // more than one. The sidebar is where a board is chosen; this is how the
  // screen says which choice it is showing.
  subtitle?: ReactNode
  // A project is a Tab host: its section strip rides in the header's tabs
  // slot rather than in a bar beneath it.
  tabs?: ReactNode
  /** Nested project flows may name their own screen while retaining project actions. */
  title?: string
}

/**
 * The one project header, used from both project entry points. In particular,
 * the Members doorway stays where it is for a channel and opens the same
 * management surface regardless of which project route the person used.
 */
export const ProjectPageHeader = ({
  actions = [],
  backLabel,
  membersAction = true,
  onBack,
  project,
  subtitle,
  tabs,
  title,
}: ProjectPageHeaderProps) => {
  const { t } = useTranslation('projects')
  const canManageMembers = useCanModifyProject(project?.id ?? null)
  const [membersOpen, setMembersOpen] = useState(false)
  const openMembers = useCallback(() => setMembersOpen(true), [])
  const given = typeof actions === 'function' ? actions(openMembers) : actions
  const projectActions: PageHeaderAction[] = project && membersAction
    ? [
        ...given,
        {
          icon: faUsers,
          id: 'project-members',
          label: t('boardView.members', { count: project.memberCount }),
          onSelect: openMembers,
          priority: 80,
        },
      ]
    : given

  return (
    <>
      <ScreenHeader
        actions={projectActions}
        backLabel={backLabel}
        onBack={onBack}
        subtitle={subtitle}
        tabs={tabs}
        title={title ?? project?.name ?? t('boardView.project')}
      />
      {membersOpen && project ? (
        <ProjectMembersDialog
          canManage={canManageMembers}
          onClose={() => setMembersOpen(false)}
          project={project}
        />
      ) : null}
    </>
  )
}
