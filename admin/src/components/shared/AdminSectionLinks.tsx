import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsRow } from './SettingsRows'
import { Icon } from '../primitives/icons'
import {
  adminNavItemTranslationKey,
  getAdminHomeDoorways,
} from '../../layouts/admin-shell/admin-nav-items'
import { useAdminNavViewer } from '../../layouts/admin-shell/admin-menu/useAdminNavViewer'

/** Child destinations shown as compact rows on their owning Admin home. */
export const AdminSectionLinks = ({
  pathname: explicitPath,
}: { pathname?: string } = {}) => {
  const location = useLocation()
  const { t } = useTranslation('shell')
  const { t: commonT } = useTranslation('common')
  const viewer = useAdminNavViewer()
  const pathname = explicitPath ?? location.pathname
  const section = getAdminHomeDoorways(pathname, viewer)
  if (!section) return null
  const row = (item: (typeof section.destinations)[number]) => (
    <SettingsRow
      key={item.path}
      description={item.linkDescriptionKey
        ? t(item.linkDescriptionKey)
        : item.scopeHint ? t(`adminNav.adminNavigation.scopes.${item.scopeHint}`) : undefined}
      layout="compact-action"
      title={(
        <span className="inline-flex items-center gap-2">
          {item.superuserOnly ? <Icon aria-hidden="true" name="lock" size="sm" /> : null}
          {t(adminNavItemTranslationKey(item.path) ?? item.label)}
        </span>
      )}
    >
      <Link className="admin-button admin-button-secondary" to={item.path}>
        {item.linkActionLabelKey ? t(item.linkActionLabelKey) : commonT('open')}
      </Link>
    </SettingsRow>
  )
  if (section.group.doorwayLayout === 'sections') {
    return (
      <div className="admin-section-links">
        {section.destinations.map((item) => (
          <SettingsGroup
            key={item.path}
            description={item.linkDescriptionKey ? t(item.linkDescriptionKey) : undefined}
            title={t(adminNavItemTranslationKey(item.path) ?? item.label)}
          >
            <SettingsRow
              layout="compact-action"
              title={item.linkRowTitleKey
                ? t(item.linkRowTitleKey)
                : t('adminNav.adminNavigation.openDestination')}
            >
              <Link className="admin-button admin-button-secondary" to={item.path}>
                {item.linkActionLabelKey ? t(item.linkActionLabelKey) : commonT('open')}
              </Link>
            </SettingsRow>
          </SettingsGroup>
        ))}
      </div>
    )
  }
  return (
    <div className="admin-section-links">
      <SettingsGroup
        description={section.group.doorwayDescriptionKey
          ? t(section.group.doorwayDescriptionKey)
          : undefined}
        title={section.group.doorwayTitleKey
          ? t(section.group.doorwayTitleKey)
          : t('adminNav.adminNavigation.moreInSection')}
      >
        {section.destinations.map(row)}
      </SettingsGroup>
    </div>
  )
}
