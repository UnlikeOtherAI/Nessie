import { useTranslation } from 'react-i18next'

import { useProjectDocumentsMenu } from '../../../components/features/knowledge/finder/project-documents-menu'
import type { SidebarBranchAdapter } from '../../../components/shared/sidebar-menu'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { useCanModifyProject } from '../../../facades/projects/administration'
import { projectSectionItems, type ProjectSectionItemsInput } from './project-section-items'

export type ProjectSectionsParams = Omit<
  ProjectSectionItemsInput,
  'boards' | 'boardsState' | 'canModifyProject' | 'documents' | 'onRetryBoards' | 't'
>

/**
 * A project's sections, as the rows under its row in the Projects menu. It is
 * mounted while the project is open, so the boards are read for an open
 * project and no other — and that one read is what says whether the project
 * runs sprints, and so whether Backlog and Insights belong in the list. The
 * project's documents come from its Docs tab, while that tab is in Tree view.
 */
export const ProjectSectionsBranch: SidebarBranchAdapter<ProjectSectionsParams> = ({
  children,
  params,
}) => {
  const { t: shell } = useTranslation('shell')
  const { t: projects } = useTranslation('projects')
  const boardsQuery = useProjectBoards(params.projectId)
  const canModifyProject = useCanModifyProject(params.projectId)
  const documents = useProjectDocumentsMenu(params.projectId)

  return children({
    items: projectSectionItems({
      ...params,
      boards: boardsQuery.data ?? [],
      boardsState: boardsQuery.isLoading ? 'loading' : boardsQuery.isError ? 'failed' : 'ready',
      canModifyProject,
      documents,
      onRetryBoards: () => void boardsQuery.refetch(),
      t: { projects, shell },
    }),
    status: 'ready',
  })
}
