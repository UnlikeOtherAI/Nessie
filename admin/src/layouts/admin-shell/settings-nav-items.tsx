import { GoogleGMark } from '../../components/shared/GoogleProductIcon';
import type { SidebarMenuRow } from '../../components/shared/sidebar-menu';

/** What the Your settings list needs to know about the person reading it. */
export type SettingsNavViewer = {
  /**
   * The billing service answered this person's capability read: there is a
   * billing subject to show them their usage of.
   */
  billingAvailable: boolean;
  /** A guest of this team: no work accounts, team mail or computers (docs/standards/project-guests.md). */
  guest?: boolean;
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
    | 'security';
  /**
   * The mark before the label, by its name in the icon library. A provider's
   * own mark says whose something is, so it is a picture and not a name.
   */
  leading: SidebarMenuRow['leading'];
  superuserOnly?: boolean;
  visibleTo?: (viewer: SettingsNavViewer) => boolean;
};

const notAGuest = (viewer: SettingsNavViewer): boolean => !viewer.guest;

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
  { path: '/settings/google', labelKey: 'google', leading: <GoogleGMark />, visibleTo: notAGuest },
  { path: '/settings/accounts', labelKey: 'accounts', leading: { icon: 'connections' }, visibleTo: notAGuest },
  { path: '/settings/computers', labelKey: 'computers', leading: { icon: 'computer' }, visibleTo: notAGuest },
  { path: '/settings/security', labelKey: 'security', leading: { icon: 'security' } },
];

export const isSettingsNavItemVisible = (
  item: SettingsNavItem,
  viewer: SettingsNavViewer,
): boolean => item.visibleTo?.(viewer) ?? true;

/** Whether an address under `/settings` is one this person has; a page that is not listed is not judged here. */
export const isSettingsPathVisible = (pathname: string, viewer: SettingsNavViewer): boolean => {
  const item = SETTINGS_NAV.find((entry) => isSettingsNavItemActive(entry, pathname));
  return !item || isSettingsNavItemVisible(item, viewer);
};

/** A page and the records opened from it: a status, an account, a program. */
export const isSettingsNavItemActive = (item: SettingsNavItem, pathname: string): boolean =>
  pathname === item.path || pathname.startsWith(`${item.path}/`);
