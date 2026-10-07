import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { Select } from './FormControls'
import {
  ADMIN_NAV,
  getAdminNavHome,
  adminNavItemTranslationKey,
  isAdminNavGroupVisible,
  isAdminNavItemActive,
  isAdminNavItemVisible,
  type AdminNavGroup,
  type AdminNavViewer,
} from '../../layouts/admin-shell/admin-nav-items'
import { useAdminNavViewer } from '../../layouts/admin-shell/admin-menu/useAdminNavViewer'

/** Keeps personal and organisation versions of one control set explicit. */
export const AdminScopeSwitch = ({ pathname, pageTabs }: {
  pathname: string
  pageTabs?: ReactNode
}) => {
  const viewer = useAdminNavViewer()
  const group = ADMIN_NAV.find((candidate) =>
    candidate.navigationMode === 'scope'
    && isAdminNavGroupVisible(candidate, viewer)
    && candidate.items.some((item) => isAdminNavItemActive(item, pathname)))
  if (!group) return pageTabs ?? null
  return <ScopeSelector group={group} pageTabs={pageTabs} pathname={pathname} viewer={viewer} />
}

const ScopeSelector = ({ group, pageTabs, pathname, viewer }: {
  group: AdminNavGroup
  pageTabs?: ReactNode
  pathname: string
  viewer: AdminNavViewer
}) => {
  const { t } = useTranslation('shell')
  const navigate = useNavigate()
  const items = group.items.filter((item) => isAdminNavItemVisible(item, viewer))
  const selected = items.find((item) => isAdminNavItemActive(item, pathname))
  if (!selected) return pageTabs ?? null
  const home = getAdminNavHome(group, viewer)
  const labelFor = (item: (typeof items)[number]): string => {
    const scope = item.scopeHint
    return scope
      ? t(`adminNav.adminNavigation.scopes.${scope}`)
      : t(adminNavItemTranslationKey(item.path) ?? item.label)
  }
  return (
    <div className="admin-screen-navigation admin-screen-navigation-scope">
      {pageTabs ? <div className="admin-screen-navigation-page-tabs">{pageTabs}</div> : null}
      <label className="admin-screen-scope-control">
        <span>{t('adminNav.adminNavigation.scopeLabel')}</span>
        {items.length > 1 ? (
          <Select
            aria-label={t('adminNav.adminNavigation.scopeLabel')}
            className="admin-screen-scope-select"
            onChange={(event) => navigate(event.target.value)}
            size="compact"
            value={selected.path}
          >
            {items.map((item) => <option key={item.path} value={item.path}>{labelFor(item)}</option>)}
          </Select>
        ) : <span className="admin-screen-scope-value">{home ? labelFor(home) : labelFor(selected)}</span>}
      </label>
    </div>
  )
}
