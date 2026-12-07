import type { SidebarMenuRow } from '../../components/shared/sidebar-menu';
import { personalSettingsPath } from '../../navigation/personal-settings-path';
import { SETTINGS_NAV, isSettingsNavItemVisible } from './settings-nav-items';

/**
 * What the nav knows about the person reading it. Visibility is decided from
 * this alone — entitlement, never ambient route or session context.
 */
export type AdminNavViewer = {
  billingAvailable?: boolean;
  canManageBilling?: boolean;
  canReadTeamUsage?: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  isSuperAdmin: boolean;
  /** A super user who also holds the platform safeguarding flag. */
  isSafeguardingReviewer?: boolean;
  /** Live UOA capability (or the local-mode owner/admin fallback). */
  canManageOrganization: boolean;
  canSeeTeamDanger?: boolean;
  /**
   * An UnlikeOtherAI session: UOA owns membership, and the team roster
   * (`GET /api/team/members`) is entitlement-scoped to any active member
   * rather than to owners.
   */
  isUoaSession: boolean;
};

export type AdminNavItem = {
  /** A nested content home inside this Admin group. */
  parentPath?: string;
  tone?: 'danger';
  path: string;
  label: string;
  /** The mark before the label, by its name in the icon library. */
  leading: SidebarMenuRow['leading'];
  organizationAdminOnly?: boolean;
  superuserOnly?: boolean;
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
  /** The audience named beneath its content group when routes have distinct homes. */
  scopeHint?: 'personal' | 'team' | 'organisation' | 'teamOrOrganisation';
  /**
   * Its content is already a section of the group's home page, so the home
   * does not also list it as a row to open. The route stays, for an alert or
   * a pasted address that names it.
   */
  embeddedInHome?: boolean;
  /** Localized copy for its owning-home doorway, when it needs a distinct explanation. */
  linkDescriptionKey?: string;
};

export type AdminNavGroupId =
  | 'agents' | 'workflows' | 'computers' | 'billing' | 'security' | 'connections'
  | 'finance' | 'preferences' | 'appearance' | 'people' | 'models' | 'clients' | 'phoneNumbers' | 'emailAddresses'
  | 'advanced' | 'enterprise' | 'superUsers';

export type AdminNavGroup = {
  id: AdminNavGroupId;
  heading: string;
  /** Stable mark for the content home, independent of viewer-specific children. */
  leading: SidebarMenuRow['leading'];
  /** Destinations presented as audience switches or tabs in their shared home. */
  navigationMode?: 'tabs';
  /** Initial URL state when opening this home from the Admin menu. */
  homeSearch?: string;
  /** Specific copy for the destination section placed on this group's home. */
  doorwayTitleKey?: string;
  doorwayDescriptionKey?: string;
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

export const SUPER_USERS_PATH = '/admin/advanced/super-users';

const ownerOrAdmin = ({ isAdmin, isOwner }: AdminNavViewer): boolean => isOwner || isAdmin;

const personalAdminItem = (labelKey: (typeof SETTINGS_NAV)[number]['labelKey']): AdminNavItem => {
  const item = SETTINGS_NAV.find((candidate) => candidate.labelKey === labelKey)
  if (!item) throw new Error(`Missing personal settings entry: ${labelKey}`)
  return {
    path: personalSettingsPath(item.path, '/admin/personal/profile'),
    label: item.labelKey,
    leading: item.leading,
    ...(item.superuserOnly ? { superuserOnly: true } : {}),
    scopeHint: 'personal',
    visibleTo: (viewer) => isSettingsNavItemVisible(item, {
      billingAvailable: viewer.billingAvailable ?? false,
      isSuperAdmin: viewer.isSuperAdmin,
    }),
  }
}

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    // What people use to configure and operate agents.
    id: 'agents',
    heading: 'Agents',
    leading: { icon: 'person' },
    navigationMode: 'tabs',
    collapsedByDefault: true,
    items: [
      { path: '/admin/agents', label: 'Agents', leading: { icon: 'person' } },
      { path: '/admin/site-agents', label: 'Site agents', leading: { icon: 'apps' },
        visibleTo: ownerOrAdmin, scopeHint: 'team' },
      {
        path: '/admin/agent-store', label: 'Agent Store', leading: { icon: 'agentStore' },
      },
    ],
  },
  {
    id: 'workflows',
    heading: 'Workflows',
    leading: { icon: 'automations' },
    homeSearch: '?tab=workflows',
    items: [
      {
        path: '/admin/automations', label: 'Automations', leading: { icon: 'automations' },
      },
    ],
  },
  {
    id: 'computers',
    heading: 'Computers',
    leading: { icon: 'computer' },
    collapsedByDefault: true,
    items: [
      { path: '/admin/computers', label: 'Computers', leading: { icon: 'computer' } },
    ],
  },
  {
    id: 'finance', heading: 'Finance', visibleTo: viewer => viewer.isSuperAdmin, leading: { icon: 'credits' },
    items: [{ path: '/admin/finance', label: 'Finance settings', leading: { icon: 'credits' }, superuserOnly: true, visibleTo: viewer => viewer.isSuperAdmin, scopeHint: 'team' }],
  },
  {
    id: 'billing',
    heading: 'Usage + Billing',
    leading: { icon: 'credits' },
    collapsedByDefault: true,
    doorwayTitleKey: 'adminNav.adminNavigation.doorways.billingTitle',
    doorwayDescriptionKey: 'adminNav.adminNavigation.doorways.billingDescription',
    items: [
      { path: '/admin/billing', label: 'Credits and billing',
        visibleTo: (viewer) => viewer.canManageBilling === true || viewer.canReadTeamUsage === true,
        leading: { icon: 'credits' }, scopeHint: 'organisation' },
      {
        path: '/admin/usage', label: 'Operations usage',
        visibleTo: (viewer) => ownerOrAdmin(viewer) || viewer.canManageBilling === true,
        leading: { icon: 'barChart' }, scopeHint: 'organisation',
      },
    ],
  },
  {
    id: 'security',
    heading: 'Security',
    leading: { icon: 'security' },
    collapsedByDefault: true,
    items: [
      // Everybody's: their own keys, programs and devices, with the organisation's
      // programs, single sign-on and audit trail beside them for the people who run it.
      { path: '/admin/security', label: 'Security', leading: { icon: 'security' } },
    ],
  },
  {
    id: 'connections',
    heading: 'Apps and connections',
    leading: { icon: 'apps' },
    collapsedByDefault: true,
    doorwayTitleKey: 'adminNav.adminNavigation.doorways.connectionsTitle',
    doorwayDescriptionKey: 'adminNav.adminNavigation.doorways.connectionsDescription',
    items: [
      { path: '/admin/apps', label: 'Apps', leading: { icon: 'apps' } },
      personalAdminItem('google'),
      personalAdminItem('accounts'),
      { path: '/admin/connections', label: 'Company connections', visibleTo: ownerOrAdmin, leading: { icon: 'connections' }, scopeHint: 'teamOrOrganisation' },
    ],
  },
  {
    id: 'preferences',
    heading: 'Profile',
    leading: { icon: 'settings' },
    collapsedByDefault: true,
    doorwayTitleKey: 'adminNav.adminNavigation.doorways.preferencesTitle',
    doorwayDescriptionKey: 'adminNav.adminNavigation.doorways.preferencesDescription',
    items: [
      personalAdminItem('profile'),
      {
        ...personalAdminItem('notifications'),
        embeddedInHome: true,
        linkDescriptionKey: 'adminNav.adminNavigation.preferenceDescriptions.notifications',
      },
      {
        ...personalAdminItem('status'),
        embeddedInHome: true,
        linkDescriptionKey: 'adminNav.adminNavigation.preferenceDescriptions.status',
      },
    ],
  },
  {
    id: 'appearance',
    heading: 'Appearance',
    leading: { icon: 'appearance' },
    collapsedByDefault: true,
    items: [personalAdminItem('appearance')],
  },
  {
    id: 'people',
    heading: 'People',
    leading: { icon: 'users' },
    collapsedByDefault: true,
    doorwayTitleKey: 'adminNav.adminNavigation.doorways.peopleTitle',
    doorwayDescriptionKey: 'adminNav.adminNavigation.doorways.peopleDescription',
    items: [
      {
        path: '/admin/people',
        label: 'People',
        visibleTo: ({ canManageOrganization, isAdmin, isOwner, isUoaSession }) =>
          isUoaSession || isOwner || isAdmin || canManageOrganization,
        leading: { icon: 'users' },
      },
      {
        // What needs a decision, for the people who make them: the
        // organisation's owners and admins, and anybody the sign-in provider
        // says administers it. Admin still opens on Agents, and the People
        // entry opens the roster it is named for; this is one row beneath it.
        path: '/admin/overview',
        label: 'Overview',
        visibleTo: ({ canManageOrganization, isAdmin, isOwner }) =>
          isOwner || isAdmin || canManageOrganization,
        leading: { icon: 'checklist' },
      },
      { path: '/admin/teams', label: 'Teams', leading: { icon: 'team' } },
      {
        path: '/admin/organisation',
        label: 'Organisation',
        visibleTo: ({ canManageOrganization }) => canManageOrganization,
        leading: { icon: 'organisation' },
      },
    ],
  },
  {
    id: 'enterprise',
    heading: 'Enterprise',
    leading: { icon: 'organisation' },
    collapsedByDefault: true,
    items: [
      {
        path: '/admin/enterprise',
        label: 'Enterprise',
        visibleTo: ({ canManageOrganization, isUoaSession }) => canManageOrganization && isUoaSession,
        leading: { icon: 'organisation' },
      },
    ],
  },
  {
    id: 'models',
    heading: 'AI models',
    leading: { icon: 'aiModels' },
    collapsedByDefault: true,
    items: [
      // Everybody's: an owner or admin chooses there, anybody else reads what applies and whom to ask.
      { path: '/admin/models', label: 'AI models', leading: { icon: 'aiModels' } },
    ],
  },
  {
    id: 'clients',
    heading: 'Clients',
    leading: { icon: 'channel' },
    collapsedByDefault: true,
    doorwayTitleKey: 'adminNav.adminNavigation.doorways.clientsTitle',
    doorwayDescriptionKey: 'adminNav.adminNavigation.doorways.clientsDescription',
    items: [
      { path: '/comms/accounts', label: 'Channels', leading: { icon: 'channel' } },
      { path: '/comms/saved-replies', label: 'Saved replies', leading: { icon: 'savedReplies' } },
      { path: '/comms/email-tracking', label: 'Email tracking', leading: { icon: 'message' } },
      { path: '/comms/crm-settings', label: 'Customer records', leading: { icon: 'database' } },
      { parentPath: '/comms/crm-settings', embeddedInHome: true, path: '/comms/sales-lifecycle', label: 'Sales lifecycle', leading: { icon: 'lifecycleStage' } },
      { path: '/comms/translation-settings', label: 'Languages & translation', leading: { icon: 'message' } },
    ],
  },
  {
    // The organisation's SMS numbers and their country applications: bought, named and allocated to a
    // team here; each team then picks the agent that answers. Its own row, not a link at the foot of
    // another home, because an owner looking for "phone numbers" scans the menu for those words.
    id: 'phoneNumbers',
    heading: 'Phone numbers',
    leading: { icon: 'phone' },
    items: [
      { path: '/admin/phone-numbers', label: 'Phone numbers', leading: { icon: 'phone' }, visibleTo: ownerOrAdmin },
    ],
  },
  {
    // Anyone can open their own email settings. Team addresses are managed
    // by organisation owners and admins for the selected team.
    id: 'emailAddresses',
    heading: 'Email addresses',
    leading: { icon: 'mail' },
    items: [
      { path: '/admin/email-addresses', label: 'Email addresses', leading: { icon: 'mail' } },
    ],
  },
  {
    // Organisation managers retain the tool registry and its Danger tab.
    id: 'advanced',
    heading: 'Advanced',
    leading: { icon: 'sliders' },
    collapsedByDefault: true,
    items: [
      { path: '/admin/advanced/tools', label: 'Tool registry', leading: { icon: 'tools' },
        visibleTo: (viewer) => ownerOrAdmin(viewer) || viewer.isSuperAdmin || viewer.canSeeTeamDanger === true },
    ],
  },
  {
    id: 'superUsers',
    heading: 'Super users',
    leading: { icon: 'shieldCheck' },
    visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
    items: [
      { path: SUPER_USERS_PATH, label: 'Super users', leading: { icon: 'shieldCheck' },
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/skills', label: 'Skills', visibleTo: (viewer) => viewer.isSuperAdmin,
        leading: { icon: 'book' },
      },
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/access-rules',
        label: 'Access rules',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'accessRules' },
      },
      { parentPath: SUPER_USERS_PATH, path: '/admin/advanced/browsers', label: 'Cloud browsers',
        visibleTo: (viewer) => viewer.isSuperAdmin, leading: { icon: 'apps' } },
      { parentPath: SUPER_USERS_PATH, path: '/admin/advanced/pricing', label: 'Model pricing', visibleTo: (viewer) => viewer.isSuperAdmin, leading: { icon: 'pricing' } },
      // The installation's plan: the model and effort behind each tier, per residency.
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/models',
        label: 'AI models',
        visibleTo: (viewer) => viewer.isSuperAdmin,
        leading: { icon: 'aiModels' },
      },
      // An organisation's named models for kinds of work; only the operator names a model.
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/model-profiles',
        label: 'Model profiles',
        visibleTo: (viewer) => viewer.isSuperAdmin,
        leading: { icon: 'bookmark' },
      },
      { parentPath: SUPER_USERS_PATH, path: '/admin/advanced/telemetry', label: 'Telemetry', visibleTo: (viewer) => viewer.isSuperAdmin, leading: { icon: 'telemetry' } },
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/announcements',
        label: 'Announcements',
        visibleTo: (viewer) => viewer.isSuperAdmin,
        leading: { icon: 'announcements' },
      },
      {
        // Deployment-wide infrastructure (worker heartbeat, queue, dead jobs).
        // `GET /api/ops/health` requires `User.superAdmin`.
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/health',
        label: 'System health',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'health' },
      },
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/tool-feedback', label: 'System tool feedback',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin, leading: { icon: 'tools' },
      },
      {
        // The agents Nessie offers every team. `GET /api/agent-templates` requires `User.superAdmin`.
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/agent-templates',
        label: 'Agent templates',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'agentStore' },
      },
      {
        // Public Agent Store submissions waiting for a decision.
        // `GET /api/agent-store/review` requires `User.superAdmin`.
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/agent-store-review',
        label: 'Agent Store review',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'shieldCheck' },
      },
      {
        // Safeguarding cases. `GET /api/safeguarding/cases` requires the flag as well as `User.superAdmin`.
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/safeguarding',
        label: 'Safeguarding',
        visibleTo: ({ isSuperAdmin, isSafeguardingReviewer }) => isSuperAdmin && isSafeguardingReviewer === true,
        leading: { icon: 'shieldCheck' },
      },
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/push',
        label: 'Mobile push setup',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'mobilePush' },
      },
      {
        parentPath: SUPER_USERS_PATH, path: '/admin/advanced/debug',
        label: 'Session debug',
        visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
        leading: { icon: 'debug' },
      },
    ],
  },
];

/** Translation lookup IDs stay alongside this registry's stable route IDs. */
export const adminNavGroupTranslationKey = (id: AdminNavGroupId): string =>
  `adminNav.adminNavigation.groups.${id}`

const ADMIN_NAV_ITEM_TRANSLATION_KEYS: Record<string, string> = {
  [SUPER_USERS_PATH]: 'superUsers',
  '/comms/accounts': 'clientChannels',
  '/comms/saved-replies': 'savedReplies',
  '/comms/email-tracking': 'clientTracking',
  '/comms/crm-settings': 'customerRecords',
  '/comms/sales-lifecycle': 'clientSalesLifecycle',
  '/comms/translation-settings': 'clientTranslation',
  '/admin/agents': 'agents',
  '/admin/site-agents': 'siteAgents',
  '/admin/agent-store': 'agentStore',
  '/admin/apps': 'apps',
  '/admin/computers': 'computers',
  '/admin/automations': 'automations',
  '/admin/overview': 'overview',
  '/admin/people': 'people',
  '/admin/teams': 'teams',
  '/admin/phone-numbers': 'phoneNumbers',
  '/admin/email-addresses': 'emailAddresses',
  '/admin/enterprise': 'enterprise',
  '/admin/organisation': 'organisation',
  '/admin/models': 'models',
  '/admin/connections': 'companyConnections',
  '/admin/keys': 'keys',
  '/admin/usage': 'operationsUsage',
  '/admin/finance': 'finance',
  '/admin/billing': 'billing',
  '/admin/security': 'security',
  '/admin/advanced/tools': 'toolRegistry',
  '/admin/advanced/access-rules': 'accessRules',
  '/admin/advanced/pricing': 'modelPricing',
  '/admin/advanced/browsers': 'cloudBrowsers',
  '/admin/advanced/models': 'superModels',
  '/admin/advanced/model-profiles': 'modelProfiles',
  '/admin/advanced/telemetry': 'telemetry',
  '/admin/advanced/skills': 'skills',
  '/admin/advanced/announcements': 'announcements',
  '/admin/advanced/health': 'systemHealth',
  '/admin/advanced/tool-feedback': 'toolFeedback',
  '/admin/advanced/agent-store-review': 'agentStoreReview',
  '/admin/advanced/safeguarding': 'safeguarding',
  '/admin/advanced/agent-templates': 'agentTemplates',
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
  (item.parentPath !== SUPER_USERS_PATH || viewer.isSuperAdmin)
  && (item.visibleTo ? item.visibleTo(viewer) : !item.organizationAdminOnly || ownerOrAdmin(viewer));

export const isAdminNavGroupVisible = (group: AdminNavGroup, viewer: AdminNavViewer): boolean =>
  group.visibleTo
    ? group.visibleTo(viewer)
    : group.items.some((item) => isAdminNavItemVisible(item, viewer));

/** The first entitlement-visible destination is the one stable home for a group. */
export const getAdminNavHome = (
  group: AdminNavGroup,
  viewer: AdminNavViewer,
): AdminNavItem | undefined => group.items.find((item) => isAdminNavItemVisible(item, viewer));

/** Child links belong to their exact, entitlement-visible content home. */
export const getAdminHomeDoorways = (
  pathname: string,
  viewer: AdminNavViewer,
): { group: AdminNavGroup; destinations: AdminNavItem[] } | null => {
  const group = ADMIN_NAV.find((candidate) =>
    !candidate.navigationMode
    && isAdminNavGroupVisible(candidate, viewer)
    && candidate.items.some((item) => item.path === pathname))
  if (!group) return null
  const home = getAdminNavHome(group, viewer)
  const parent = group.items.find((item) => item.path === pathname && isAdminNavItemVisible(item, viewer))
  if (!parent) return null
  const destinations = group.items.filter((item) =>
    item.path !== pathname && (item.parentPath ?? home?.path) === pathname
    && !item.embeddedInHome && isAdminNavItemVisible(item, viewer))
  return destinations.length > 0 ? { destinations, group } : null
}

/**
 * Whether `pathname` lights up this item: its own path or anything beneath it,
 * so detail pages keep their content home active. The legacy Your computers
 * route shares the Admin computers home and keeps that same group discoverable.
 */
export const isAdminNavItemActive = (item: AdminNavItem, pathname: string): boolean =>
  pathname === item.path
  || pathname.startsWith(`${item.path}/`)
  || (item.path === '/admin/computers'
    && (pathname === '/admin/personal/computers' || pathname.startsWith('/admin/personal/computers/')));
