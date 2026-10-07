import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { TabBar } from '../primitives/TabBar'
import { Select } from './FormControls'
import { Icon } from '../primitives/icons'
import { useUoaBillingCapability } from '../../facades/billing/hooks'
import { useCurrentOrganization } from '../../facades/organization/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  ADMIN_NAV,
  adminNavItemTranslationKey,
  isAdminNavItemActive,
  isAdminNavItemVisible,
  type AdminNavGroup,
  type AdminNavItem,
  type AdminNavViewer,
} from '../../layouts/admin-shell/admin-nav-items'

type AdminSectionTabsProps = {
  pageTabs?: ReactNode
  pathname: string
}

const destinationLabel = (
  item: AdminNavItem,
  group: AdminNavGroup,
  labels: ReadonlyMap<string, string>,
  t: (key: string) => string,
): string => {
  if (group.navigationMode === 'scope' && item.scopeHint) {
    return t(`adminNav.adminNavigation.scopes.${item.scopeHint}`)
  }
  return labels.get(item.path) ?? item.label
}

/** Route-backed subnavigation shared by every Admin screen header. */
export const AdminSectionTabs = ({ pageTabs, pathname }: AdminSectionTabsProps) => {
  const { t } = useTranslation('shell')
  const navigate = useNavigate()
  const { me } = useAuthSession()
  const organization = useCurrentOrganization()
  const billing = useUoaBillingCapability()
  const viewer = useMemo<AdminNavViewer>(() => ({
    billingAvailable: billing.isSuccess,
    canManageBilling: billing.data?.canManageBilling === true,
    isAdmin: me?.user.roleIds.includes('admin') ?? false,
    isOwner: me?.user.roleIds.includes('owner') ?? false,
    isSuperAdmin: me?.user.superAdmin ?? false,
    canManageOrganization: organization.data?.administration.status === 'allowed',
    isUoaSession: me?.auth.providerType === 'uoa',
  }), [billing.data?.canManageBilling, billing.isSuccess, me, organization.data?.administration.status])
  const group = ADMIN_NAV.find((candidate) =>
    candidate.items.some((item) => isAdminNavItemActive(item, pathname)))
  const items = useMemo(() => group?.items.filter((item) => isAdminNavItemVisible(item, viewer)) ?? [], [group, viewer])
  const labels = useMemo(() => new Map(items.map((item) => [
    item.path,
    t(adminNavItemTranslationKey(item.path) ?? item.label),
  ])), [items, t])
  const selected = items.find((item) => isAdminNavItemActive(item, pathname))

  if (!group || !selected) return pageTabs ?? null

  const scopeSwitch = group.navigationMode === 'scope'
  // Agent Store and Automations are in-context sections beneath the agent
  // table, not peers in a route-tab strip. The Agents page renders their
  // shared compact rows below its own list.
  if (group.id === 'agents' || (!scopeSwitch && items.length < 2)) return pageTabs ?? null
  const destinationItems = items.map((item) => ({
    icon: item.superuserOnly ? <Icon name="lock" /> : undefined,
    label: destinationLabel(item, group, labels, t),
    title: labels.get(item.path),
    value: item.path,
  }))

  return (
    <div className={`admin-screen-navigation${scopeSwitch ? ' admin-screen-navigation-scope' : ''}`}>
      {scopeSwitch ? (
        pageTabs ? <div className="admin-screen-navigation-page-tabs">{pageTabs}</div> : null
      ) : (
        <TabBar
          ariaLabel={t(`adminNav.adminNavigation.groups.${group.id}`)}
          items={destinationItems}
          onChange={(path) => navigate(path)}
          role="tablist"
          size="md"
          value={selected.path}
          variant="underline"
        />
      )}
      {scopeSwitch ? (
        <label className="admin-screen-scope-control">
          <span>{t('adminNav.adminNavigation.scopeLabel')}</span>
          {destinationItems.length > 1 ? (
            <Select
              aria-label={t('adminNav.adminNavigation.scopeLabel')}
              className="admin-screen-scope-select"
              onChange={(event) => navigate(event.target.value)}
              size="compact"
              value={selected.path}
            >
              {destinationItems.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          ) : <span className="admin-screen-scope-value">{destinationItems[0]?.label}</span>}
        </label>
      ) : pageTabs ? <div className="admin-screen-navigation-page-tabs">{pageTabs}</div> : null}
    </div>
  )
}
