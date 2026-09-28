import { faGoogle } from '@fortawesome/free-brands-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { ReactNode } from 'react';
import {
  bellIcon,
  computerIcon,
  connectionsIcon,
  creditsIcon,
  keyIcon,
  paletteIcon,
  personIcon,
  shieldIcon,
  statusIcon,
} from './nav-icons';

/** What the Your settings list needs to know about the person reading it. */
export type SettingsNavViewer = {
  /**
   * The billing service answered this person's capability read: there is a
   * billing subject to show them their usage of.
   */
  billingAvailable: boolean;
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
  icon: ReactNode;
  visibleTo?: (viewer: SettingsNavViewer) => boolean;
};

/**
 * Your settings — the pages about the person reading them, opened from the
 * avatar menu. On `/settings/*` this is the sidebar column, and on a phone
 * `/settings` is this list.
 */
export const SETTINGS_NAV: SettingsNavItem[] = [
  { path: '/settings/profile', labelKey: 'profile', icon: personIcon },
  { path: '/settings/notifications', labelKey: 'notifications', icon: bellIcon },
  { path: '/settings/appearance', labelKey: 'appearance', icon: paletteIcon },
  { path: '/settings/status', labelKey: 'status', icon: statusIcon },
  { path: '/settings/google', labelKey: 'google', icon: <FontAwesomeIcon icon={faGoogle} /> },
  { path: '/settings/accounts', labelKey: 'accounts', icon: connectionsIcon },
  { path: '/settings/computers', labelKey: 'computers', icon: computerIcon },
  { path: '/settings/keys', labelKey: 'keys', icon: keyIcon },
  {
    // A person's own usage of the billing service's credits. Present only
    // where the billing service is configured and answers for this person.
    path: '/settings/usage',
    labelKey: 'usage',
    visibleTo: ({ billingAvailable }) => billingAvailable,
    icon: creditsIcon,
  },
  { path: '/settings/security', labelKey: 'security', icon: shieldIcon },
];

export const isSettingsNavItemVisible = (
  item: SettingsNavItem,
  viewer: SettingsNavViewer,
): boolean => item.visibleTo?.(viewer) ?? true;

/** A page and the records opened from it: a status, an account, a program. */
export const isSettingsNavItemActive = (item: SettingsNavItem, pathname: string): boolean =>
  pathname === item.path || pathname.startsWith(`${item.path}/`);
