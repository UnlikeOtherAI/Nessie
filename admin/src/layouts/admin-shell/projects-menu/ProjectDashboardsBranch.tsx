import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { SidebarBranchAdapter } from '../../../components/shared/sidebar-menu'
import { useCreateDashboard, useDashboards } from '../../../facades/dashboards/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useCanModifyProject } from '../../../facades/projects/administration'
import { claimError } from '../../../lib/claimed-errors'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { notifyMutationError } from '../../../providers/ToastProvider'

/** Only an expanded Dashboards branch reads this project's dashboard list. */
export const ProjectDashboardsBranch: SidebarBranchAdapter<{ projectId: string }> = ({ children, params }) => {
  const { t } = useTranslation('projects')
  const { t: common } = useTranslation('common')
  const { pathname } = useLocation()
  const navigate = useOpenRoute()
  const canCreate = useCanModifyProject(params.projectId)
  const createDashboard = useCreateDashboard()
  const query = useDashboards(params.projectId)
  if (query.isLoading) return children({ status: 'loading', label: t('dashboardList.loading') })
  if (query.isError) return children({ status: 'error', message: t('dashboardList.loadError'),
    onRetry: () => void query.refetch(), retryLabel: common('retry') })
  const dashboards = query.data ?? []
  return children({ status: 'ready', items: dashboards.length ? dashboards.map(dashboard => {
    const to = `/projects/${params.projectId}/dashboards/${dashboard.id}`
    return { id: dashboard.id, kind: 'row', label: dashboard.title, leading: { icon: 'pieChart' },
      to, prewarm: to, selection: pathname === to || pathname.startsWith(`${to}/`) ? 'current' : undefined }
  }) : canCreate ? [{
    id: 'new-dashboard', kind: 'row', label: t('dashboardList.new'), leading: { icon: 'plus' },
    disabled: createDashboard.isPending,
    onSelect: () => createDashboard.mutate(
      { projectId: params.projectId, title: t('dashboardList.untitled') },
      {
        onSuccess: (created) => navigate(`/projects/${params.projectId}/dashboards/${created.id}`),
        onError: (error) => {
          claimError(error)
          notifyMutationError(formErrorMessage(error, t('dashboardList.createFailed')))
        },
      },
    ),
  }] : [{ id: 'empty', kind: 'note', text: t('dashboardList.emptyTitle'), tone: 'quiet' }] })
}
