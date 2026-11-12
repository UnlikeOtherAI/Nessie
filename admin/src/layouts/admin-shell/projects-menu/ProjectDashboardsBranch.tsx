import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { SidebarBranchAdapter } from '../../../components/shared/sidebar-menu'
import { useDashboards } from '../../../facades/dashboards/hooks'

/** Only an expanded Dashboards branch reads this project's dashboard list. */
export const ProjectDashboardsBranch: SidebarBranchAdapter<{ projectId: string }> = ({ children, params }) => {
  const { t } = useTranslation('projects')
  const { t: common } = useTranslation('common')
  const { pathname } = useLocation()
  const query = useDashboards(params.projectId)
  if (query.isLoading) return children({ status: 'loading', label: t('dashboardList.loading') })
  if (query.isError) return children({ status: 'error', message: t('dashboardList.loadError'),
    onRetry: () => void query.refetch(), retryLabel: common('retry') })
  const dashboards = query.data ?? []
  return children({ status: 'ready', items: dashboards.length ? dashboards.map(dashboard => {
    const to = `/projects/${params.projectId}/dashboards/${dashboard.id}`
    return { id: dashboard.id, kind: 'row', label: dashboard.title, leading: { icon: 'pieChart' },
      to, prewarm: to, selection: pathname === to || pathname.startsWith(`${to}/`) ? 'current' : undefined }
  }) : [{ id: 'empty', kind: 'note', text: t('dashboardList.emptyTitle'), tone: 'quiet' }] })
}
