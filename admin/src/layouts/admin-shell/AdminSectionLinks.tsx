import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsLinkRow } from '../../components/shared/SettingsRows'
import { Icon } from '../../components/primitives/icons'
import {
  adminNavItemTranslationKey,
  getAdminHomeDoorways,
} from './admin-nav-items'
import { useAdminNavViewer } from './admin-menu/useAdminNavViewer'

/**
 * Child destinations of an Admin home, as one group of link rows under the
 * page's own content. Every home lists them the same way — one heading, one
 * row per destination, the whole row the link — so a person learns the
 * pattern once instead of meeting a differently shaped doorway per section.
 */
export const AdminSectionLinks = ({
  pathname: explicitPath,
}: { pathname?: string } = {}) => {
  const location = useLocation()
  const { t } = useTranslation('shell')
  const viewer = useAdminNavViewer()
  const pathname = explicitPath ?? location.pathname
  const section = getAdminHomeDoorways(pathname, viewer)
  if (!section) return null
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
        {section.destinations.map((item) => (
          <SettingsLinkRow
            key={item.path}
            description={item.linkDescriptionKey
              ? t(item.linkDescriptionKey)
              : item.scopeHint ? t(`adminNav.adminNavigation.scopes.${item.scopeHint}`) : undefined}
            leading={item.superuserOnly ? <Icon aria-hidden="true" name="lock" size="sm" /> : undefined}
            title={<span className={item.tone === 'danger' ? 'text-[color:var(--danger)]' : undefined}>
              {t(adminNavItemTranslationKey(item.path) ?? item.label)}
            </span>}
            to={item.path}
          />
        ))}
      </SettingsGroup>
    </div>
  )
}
