import { faGoogle } from '@fortawesome/free-brands-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { SidebarMenuRow } from '../../components/shared/sidebar-menu';

/** What the Your settings list needs to know about the person reading it. */
export type SettingsNavViewer = {
  /**
   * The billing service answered this person's capability read: there is a
   * billing subject to show them their usage of.
   */
  billingAvailable: boolean;
  isSuperAdmin?: boolean;
};

export type SettingsNavItem = {
  path: string;
  labelKey:
    | 'profile'
    | 'notifications'
    | 'appearance'
    | 'status'
    | 'google'
    | 'accounts'
    | 'computers'
    | 'keys'
    | 'usage'
    | 'hubspot'
    | 'security';
  /**
   * The mark before the label, by its name in the icon library. A provider's
   * own mark says whose something is, so it is a picture and not a name.
   */
  leading: SidebarMenuRow['leading'];
  superuserOnly?: boolean;
  visibleTo?: (viewer: SettingsNavViewer) => boolean;
};

/**
 * Your settings — the pages about the person reading them, opened from the
 * avatar menu. On `/settings/*` this is the sidebar column, and on a phone
 * `/settings` is this list.
 */
export const SETTINGS_NAV: SettingsNavItem[] = [
  { path: '/settings/profile', labelKey: 'profile', leading: { icon: 'person' } },
  { path: '/settings/notifications', labelKey: 'notifications', leading: { icon: 'notifications' } },
  { path: '/settings/appearance', labelKey: 'appearance', leading: { icon: 'appearance' } },
  { path: '/settings/status', labelKey: 'status', leading: { icon: 'smile' } },
  { path: '/settings/google', labelKey: 'google', leading: <FontAwesomeIcon icon={faGoogle} /> },
  {
    path: '/settings/hubspot', labelKey: 'hubspot', leading: { icon: 'lock' }, superuserOnly: true,
    visibleTo: ({ isSuperAdmin }) => isSuperAdmin === true,
  },
  { path: '/settings/accounts', labelKey: 'accounts', leading: { icon: 'connections' } },
  { path: '/settings/computers', labelKey: 'computers', leading: { icon: 'computer' } },
  { path: '/settings/keys', labelKey: 'keys', leading: { icon: 'lock' } },
  {
    // A person's own usage of the billing service's credits. Present only
    // where the billing service is configured and answers for this person.
    path: '/settings/usage',
    labelKey: 'usage',
    visibleTo: ({ billingAvailable }) => billingAvailable,
    leading: { icon: 'credits' },
  },
  { path: '/settings/security', labelKey: 'security', leading: { icon: 'security' } },
];

export const isSettingsNavItemVisible = (
  item: SettingsNavItem,
  viewer: SettingsNavViewer,
): boolean => item.visibleTo?.(viewer) ?? true;

/** A page and the records opened from it: a status, an account, a program. */
export const isSettingsNavItemActive = (item: SettingsNavItem, pathname: string): boolean =>
  pathname === item.path || pathname.startsWith(`${item.path}/`);
