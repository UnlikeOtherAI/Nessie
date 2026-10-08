import type { TFunction } from 'i18next'

import type { SidebarMenuModel, SidebarMenuRow } from '../../../components/shared/sidebar-menu'
import {
  SETTINGS_NAV,
  isSettingsNavItemActive,
  isSettingsNavItemVisible,
  type SettingsNavViewer,
} from '../settings-nav-items'

export type SettingsMenuInput = {
  pathname: string
  t: TFunction<'shell'>
  viewer: SettingsNavViewer
}

/**
 * The Your settings list: the pages about the person reading them, under a
 * title that does not fold. No rail item is lit on these pages, so the list
 * names where the reader is.
 */
export const buildSettingsMenuModel = ({ pathname, t, viewer }: SettingsMenuInput): SidebarMenuModel => ({
  frame: 'aside',
  groups: [{
    header: { collapsible: false, label: t('overhaul.yourSettings') },
    id: 'settings',
    items: {
      items: SETTINGS_NAV
        .filter((item) => isSettingsNavItemVisible(item, viewer))
        .map((item): SidebarMenuRow => ({
          id: item.path,
          kind: 'row',
          label: t(`overhaul.settingsNav.${item.labelKey}`),
          title: item.labelKey === 'hubspot' ? t(`overhaul.settingsNav.${item.labelKey}`) : undefined,
          leading: item.leading,
          selection: isSettingsNavItemActive(item, pathname) ? 'current' : undefined,
          to: item.path,
        })),
      status: 'ready',
    },
  }],
  id: 'settings',
  label: t('overhaul.yourSettings'),
})
