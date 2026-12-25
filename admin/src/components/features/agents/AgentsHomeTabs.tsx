import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { TabBar } from '../../primitives/TabBar'

/** The same route-backed tabs on each Agents home, with list filters kept inside Agents. */
export const useAgentsHomeTabs = () => {
  const { t } = useTranslation('shell')
  const { pathname, state } = useLocation()
  const openRoute = useOpenRoute()
  const isAdmin = useIsOrganizationAdmin()
  const items = [
    { label: t('adminNav.adminNavigation.items.agents'), value: '/admin/agents' },
    ...(isAdmin ? [{ label: t('adminNav.adminNavigation.items.siteAgents'), value: '/admin/site-agents' }] : []),
    { label: t('adminNav.adminNavigation.items.agentStore'), value: '/admin/agent-store' },
  ]

  const onChange = (path: string) => {
    if (path !== pathname) void openRoute(path, { replace: true, state })
  }
  return { label: t('adminNav.adminNavigation.groups.agents'), items, onChange, pathname }
}

export const AgentsHomeTabs = () => {
  const { label, items, onChange, pathname } = useAgentsHomeTabs()
  return (
    <div className="admin-content-page-stack shrink-0 py-4" data-testid="agents-home-tabs">
      <TabBar
        ariaLabel={label}
        items={items}
        onChange={onChange}
        touchTarget
        value={pathname}
      />
    </div>
  )
}
