import { useTeamSectionAccess } from '../../../../providers/useTeamSectionAccess'
import { useTranslation } from 'react-i18next'
import { usePageInfo } from '../../../../facades/knowledge/finder-hooks'
import { projectSettingsPath } from '../../../../navigation/project-sections'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import { useKnowledge } from '../KnowledgeProvider'
import { AccessReadoutDialog } from './AccessReadoutDialog'
import { ShareDialog } from './ShareDialog'
import { sharingDialogForInfo } from './finder-menu-context'
import type { FinderDialogState } from './finder-menu-types'

/** Latest spans multiple spaces. Its row has a home but no access summary.
 * Ask about that page before choosing between a grant and a readout. */
export const FinderSharingDialog = ({ target, onClose, onLeave }: {
  target: Extract<FinderDialogState, { kind: 'share' | 'readout' | 'lookup-sharing' }>
  onClose: () => void
  onLeave?: (pageId: string) => void
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const navigate = useOpenRoute()
  const canOpenAgent = useTeamSectionAccess('admin')
  const canOpenProject = useTeamSectionAccess('projects')
  const knowledge = useKnowledge()
  const space = knowledge.selectedSpace
  const query = usePageInfo(target.kind === 'lookup-sharing' ? target.pageId : undefined)
  const loading = query.isPending || query.isPlaceholderData
  const dialog = target.kind === 'lookup-sharing' && query.isSuccess && !loading && query.data?.id === target.pageId
    ? sharingDialogForInfo(query.data) : target
  if (dialog.kind === 'lookup-sharing') return (
    <Dialog open title={t('sharingMenu')} onClose={onClose}>
      <QueryState errorLabel={t('getInfoLoadError')} loadingLabel={t('getInfoLoading')}
        query={{ isLoading: loading, isError: !loading, refetch: query.refetch }}>
        {() => null}
      </QueryState>
    </Dialog>
  )
  if (dialog.kind === 'share') return (
    <ShareDialog onClose={onClose} open pageId={dialog.pageId}
      spaceId={dialog.spaceId} subjectKind={dialog.subjectKind} title={dialog.title} />
  )
  const { access, pageId } = dialog
  return (
    <AccessReadoutDialog access={access} onClose={onClose}
      onOpenAgent={canOpenAgent ? () => {
        if (access.mode !== 'agent') return
        onClose()
        void navigate(`/admin/agents/${access.agentId}`)
      } : undefined}
      onOpenProjectMembers={canOpenProject ? () => {
        if (access.mode !== 'project') return
        onClose()
        void navigate(projectSettingsPath(access.projectId, 'people'))
      } : undefined}
      onRemoveShare={pageId && onLeave ? () => { onLeave(pageId); onClose() } : undefined}
      onSpaceSettings={space && space.id === dialog.spaceId && (space.canWrite || space.canManageAccess)
        ? () => { onClose(); knowledge.openSpaceSettings({ spaceId: space.id }) } : undefined}
      open pageId={pageId} projectName={dialog.projectName}
      subjectKind={dialog.subjectKind} title={dialog.title} />
  )
}
