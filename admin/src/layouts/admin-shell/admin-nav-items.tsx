import type { SidebarMenuRow } from '../../components/shared/sidebar-menu';
import { personalSettingsPath } from '../../navigation/personal-settings-path';
import { SETTINGS_NAV, isSettingsNavItemVisible } from './settings-nav-items';
import { smsReviewEnabled } from '../../lib/sms-review';

/**
 * What the nav knows about the person reading it. Visibility is decided from
 * this alone — entitlement, never ambient route or session context.
 */
export type AdminNavViewer = {
  billingAvailable?: boolean;
  canManageBilling?: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  isSuperAdmin: boolean;
  /** Live UOA capability (or the local-mode owner/admin fallback). */
  canManageOrganization: boolean;
  /**
   * An UnlikeOtherAI session: UOA owns membership, and the team roster
   * (`GET /api/team/members`) is entitlement-scoped to any active member
   * rather than to owners.
   */
  isUoaSession: boolean;
};

export type AdminNavItem = {
  path: string;
  label: string;
  /** The mark before the label, by its name in the icon library. */
  leading: SidebarMenuRow['leading'];
  organizationAdminOnly?: boolean;
  /**
   * The item's own entitlement rule, for the pages whose audience is not
   * "owner" or "everybody". Replaces `organizationAdminOnly` when present; `organizationAdminOnly` is
   * the shorthand for the common case.
   */
  visibleTo?: (viewer: AdminNavViewer) => boolean;
  /** Caller-scoped work that needs attention, rendered beside the label. */
  badgeCount?: number;
  badgeLabel?: string;
  badgeTestId?: string;
};

export type AdminNavGroupId = 'agents' | 'clients' | 'personal' | 'organisation' | 'advanced';

export type AdminNavGroup = {
  id: AdminNavGroupId;
  heading: string;
  /** Folded shut until the reader opens it (the choice then persists). */
  collapsedByDefault?: boolean;
  /**
   * A group may host items with distinct, non-overlapping audiences. When it
   * says nothing, it renders whenever any of its items is visible to the
   * reader; a rule here replaces that.
   */
  visibleTo?: (viewer: AdminNavViewer) => boolean;
  items: AdminNavItem[];
};

const ownerOrAdmin = ({ isAdmin, isOwner }: AdminNavViewer): boolean => isOwner || isAdmin;

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    // Everyone's: the agents they can use, and what agents use. A member opens
    // Admin and lands here.
    id: 'agents',
    heading: 'Agents',
    items: [
      { path: '/admin/agents', label: 'Agents', leading: { icon: 'person' } },
      { path: '/admin/agent-store', label: 'Agent Store', leading: { icon: 'agentStore' } },
      { path: '/admin/apps', label: 'Apps', leading: { icon: 'apps' } },
      { path: '/admin/computers', label: 'Computers', leading: { icon: 'computer' } },
      { path: '/admin/automations', label: 'Automations', leading: { icon: 'automations' } },
    ],
  },
  {
    id: 'clients',
    heading: 'Clients',
    items: [
      { path: '/comms/accounts', label: 'Channels', leading: { icon: 'channel' } },
      { path: '/comms/saved-replies', label: 'Saved replies', leading: { icon: 'savedReplies' } },
      { path: '/comms/crm-settings', label: 'Customer records', leading: { icon: 'database' } },
    ],
  },
  {
    id: 'personal',
    heading: 'Personal',
    items: SETTINGS_NAV.map((item) => ({
      path: personalSettingsPath(item.path, '/admin/personal/profile'),
      label: item.labelKey,
      leading: item.leading,
      visibleTo: (viewer) => isSettingsNavItemVisible(item, {
        billingAvailable: viewer.billingAvailable ?? false,
      }),
    })),
  },
  {
    // The organisation's administration. The group renders whenever any item
    // is visible, so a member on an SSO session — who reads their own teams'
    // rosters, as they always have — sees "Organisation · People".
    id: 'organisation',
    heading: 'Organisation',
    items: [
      {
        // What needs a decision, for the people who make them: the
        // organisation's owners and admins, and anybody the sign-in provider
        // says administers it. Admin still opens on Agents.
        path: '/admin/overview',
        label: 'Overview',
        visibleTo: ({ canManageOrganization, isAdmin, isOwner }) =>
          isOwner || isAdmin || canManageOrganization,
        leading: { icon: 'checklist' },
      },
      {
        path: '/admin/people',
        label: 'People',
        visibleTo: ({ canManageOrganization, isAdmin, isOwner, isUoaSession }) =>
          isUoaSession || isOwner || isAdmin || canManageOrganization,
        leading: { icon: 'users' },
      },
      { path: '/admin/teams', label: 'Teams', visibleTo: ownerOrAdmin, leading: { icon: 'team' } },
      { path: '/admin/businesses', label: 'Our businesses', leading: { icon: 'organisation' },
        visibleTo: (viewer) => smsReviewEnabled && ownerOrAdmin(viewer) },
      { path: '/admin/phone-numbers', label: 'Phone numbers', leading: { icon: 'phone' },
        visibleTo: (viewer) => smsReviewEnabled && ownerOrAdmin(viewer) },
      {
        path: '/admin/organisation',
        label: 'Organisation',
        visibleTo: ({ canManageOrganization }) => canManageOrganization,
        leading: { icon: 'organisation' },
      },
      { path: '/admin/models', label: 'AI models', visibleTo: ownerOrAdmin, leading: { icon: 'aiModels' } },
      {
        path: '/admin/connections',
        label: 'Company connections',
        visibleTo: ownerOrAdmin,
        leading: { icon: 'connections' },
      },
      // Writing an organisation key requires management access (`canManageSecretScope`
      // refuses every scope above personal to anyone else), so the doorway is.
      { path: '/admin/keys', label: 'Keys', organizationAdminOnly: true, leading: { icon: 'lock' } },
      // Credit budgets belong to UOA's current billing manager; local storage
      // quotas and private operational metering keep their own server gates.
      { path: '/admin/usage', label: 'Usage and limits',
        visibleTo: (viewer) => ownerOrAdmin(viewer) || viewer.canManageBilling === true,
        leading: { icon: 'barChart' } },
      {
        path: '/admin/billing',
        label: 'Credits and billing',
        visibleTo: ownerOrAdmin,
        leading: { icon: 'credits' },
      },
      {
        // The audit log keeps its organisation management gate inside
        // its tab, and organisation administrators reach the programs signed in
        // as people, Allow pairing and revocation, as before.
        path: '/admin/security',
        label: 'Security',
        visibleTo: ({ canManageOrganization, isAdmin, isOwner }) =>
          isOwner || isAdmin || canManageOrganization,
        leading: { icon: 'security' },
      },
    ],
  },
  {
    // What an owner, admin or instance operator reaches for rarely: the raw tool
    // registry, the access rule table, the prices local estimates use and the
    // usage breakdowns behind Usage and limits (the organisation's managers); the instance's
    // announcements, its health and its push credentials (the operator's); and
    // the session debug.
    id: 'advanced',
    heading: 'Advanced',
    collapsedByDefault: true,
    visibleTo: ({ isAdmin, isOwner, isSuperAdmin }) => isOwner || isAdmin || isSuperAdmin,
    items: [
      { path: '/admin/advanced/tools', label: 'Tool registry', organizationAdminOnly: true, leading: { icon: 'tools' } },
      {
        path: '/admin/advanced/access-rules',
        label: 'Access rules',
        organizationAdminOnly: true,
        leading: { icon: 'accessRules' },
      },
      { path: '/admin/advanced/pricing', label: 'Model pricing', visibleTo: (viewer) => viewer.isSuperAdmin, leading: { icon: 'pricing' } },
      // The installation's default levels, which every organisation starts from.
      {
        path: '/admin/advanced/model-levels',
        label: 'Default model levels',
        visibleTo: (viewer) => viewer.isSuperAdmin,
        leading: { icon: 'layers' },
      },
      { path: '/admin/advanced/telemetry', label: 'Telemetry', visibleTo: (viewer) => viewer.isSuperAdmin, leading: { icon: 'telemetry' } },
      {
        path: '/admin/advanced/announcements',
        label: 'Announcements',
        visibleTo: (viewer) => viewer.isSuperAdmin,
        leading: { icon: 'announcements' },
      },
      {
        // Deployment-wide infrastructure (worker heartbeat, queue, dead jobs).
        // `GET /api/ops/health` requires `User.superAdmin`.
        path: '/admin/advanced/health',
        label: 'System health',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'health' },
      },
      {
        // Public Agent Store submissions waiting for a decision.
        // `GET /api/agent-store/review` requires `User.superAdmin`.
        path: '/admin/advanced/agent-store-review',
        label: 'Agent Store review',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'shieldCheck' },
      },
      {
        path: '/admin/advanced/push',
        label: 'Mobile push setup',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'mobilePush' },
      },
      {
        path: '/admin/advanced/debug',
        label: 'Session debug',
        visibleTo: ({ isAdmin, isOwner, isSuperAdmin }) => isOwner || isAdmin || isSuperAdmin,
        leading: { icon: 'debug' },
      },
    ],
  },
];

/** Translation lookup IDs stay alongside this registry's stable route IDs. */
export const adminNavGroupTranslationKey = (id: AdminNavGroupId): string =>
  `adminNav.adminNavigation.groups.${id}`

const ADMIN_NAV_ITEM_TRANSLATION_KEYS: Record<string, string> = {
  '/comms/accounts': 'clientChannels',
  '/comms/saved-replies': 'savedReplies',
  '/comms/crm-settings': 'customerRecords',
  '/admin/agents': 'agents',
  '/admin/agent-store': 'agentStore',
  '/admin/apps': 'apps',
  '/admin/computers': 'computers',
  '/admin/automations': 'automations',
  '/admin/overview': 'overview',
  '/admin/people': 'people',
  '/admin/teams': 'teams',
  '/admin/businesses': 'ourBusinesses',
  '/admin/phone-numbers': 'phoneNumbers',
  '/admin/organisation': 'organisation',
  '/admin/models': 'models',
  '/admin/connections': 'companyConnections',
  '/admin/keys': 'keys',
  '/admin/usage': 'usage',
  '/admin/billing': 'billing',
  '/admin/security': 'security',
  '/admin/advanced/tools': 'toolRegistry',
  '/admin/advanced/access-rules': 'accessRules',
  '/admin/advanced/pricing': 'modelPricing',
  '/admin/advanced/model-levels': 'modelLevels',
  '/admin/advanced/telemetry': 'telemetry',
  '/admin/advanced/announcements': 'announcements',
  '/admin/advanced/health': 'systemHealth',
  '/admin/advanced/agent-store-review': 'agentStoreReview',
  '/admin/advanced/push': 'mobilePush',
  '/admin/advanced/debug': 'sessionDebug',
}

export const adminNavItemTranslationKey = (path: string): string | undefined => {
  const personalItem = SETTINGS_NAV.find((item) =>
    personalSettingsPath(item.path, '/admin/personal/profile') === path)
  if (personalItem) return `overhaul.settingsNav.${personalItem.labelKey}`
  const key = ADMIN_NAV_ITEM_TRANSLATION_KEYS[path]
  return key ? `adminNav.adminNavigation.items.${key}` : undefined
}

/** One gate for every item: its own rule when it has one, else `organizationAdminOnly`. */
export const isAdminNavItemVisible = (item: AdminNavItem, viewer: AdminNavViewer): boolean =>
  item.visibleTo ? item.visibleTo(viewer) : !item.organizationAdminOnly || ownerOrAdmin(viewer);

export const isAdminNavGroupVisible = (group: AdminNavGroup, viewer: AdminNavViewer): boolean =>
  group.visibleTo
    ? group.visibleTo(viewer)
    : group.items.some((item) => isAdminNavItemVisible(item, viewer));

/**
 * Whether `pathname` lights up this item: its own path or anything beneath it,
 * so an agent's page, its designer and its mailbox keep "Agents" active, and a
 * team's page keeps "Teams".
 */
export const isAdminNavItemActive = (item: AdminNavItem, pathname: string): boolean =>
  pathname === item.path || pathname.startsWith(`${item.path}/`);
