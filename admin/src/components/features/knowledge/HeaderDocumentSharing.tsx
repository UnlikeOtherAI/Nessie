import { useTeamSectionAccess } from '../../../providers/useTeamSectionAccess'
import { useTranslation } from 'react-i18next'
import { usePageInfo } from '../../../facades/knowledge/finder-hooks'
import { projectSettingsPath } from '../../../navigation/project-sections'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { AccessReadoutDialog } from './finder/AccessReadoutDialog'
import { ShareDialog } from './finder/ShareDialog'
import { useOptionalKnowledge } from './KnowledgeProvider'
import type { ShareableDocument } from './useDocumentLinkShare'

export const HeaderDocumentSharing = ({ page, onClose }: { page: ShareableDocument; onClose: () => void }) => {
  const { t } = useTranslation('knowledgeContent')
  const navigate = useOpenRoute()
  const canOpenAgent = useTeamSectionAccess('admin')
  const canOpenProject = useTeamSectionAccess('projects')
  const knowledge = useOptionalKnowledge()
  const query = usePageInfo(page.id)
  const access = query.data?.access
  if (!access) return <Dialog largeClose onClose={onClose} open title={t('publicLinks.shareTitle', { title: page.title })}>
    <QueryState errorLabel={t('publicLinks.loadFailed')} loadingLabel={t('publicLinks.loadingSharing')}
      query={{ ...query, isError: query.isError || query.data === null }}>{() => null}</QueryState>
  </Dialog>
  const subjectKind = page.kind ?? 'document'
  if (access.mode === 'personal' && access.canShare) return <ShareDialog onClose={onClose} open
    pageId={page.id} spaceId={page.spaceId} subjectKind={subjectKind} title={page.title} />
  return <AccessReadoutDialog access={access} onClose={onClose} open pageId={page.id}
    projectName={query.data?.home.projectName} subjectKind={subjectKind} title={page.title}
    onOpenAgent={canOpenAgent && access.mode === 'agent' ? () => void navigate(`/admin/agents/${access.agentId}`) : undefined}
    onOpenProjectMembers={canOpenProject && access.mode === 'project'
      ? () => void navigate(projectSettingsPath(access.projectId, 'people')) : undefined}
    onSpaceSettings={knowledge?.selectedSpace?.id === page.spaceId ? () => {
      onClose()
      knowledge.openSpaceSettings({ spaceId: page.spaceId })
    } : undefined} />
}
