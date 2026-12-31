import { fill } from '../copy'
import { defineMenu, type MenuEntry, type MenuInput, type MenuRead } from '../menu-model'
import { fieldsOf } from '../read'

type AdminMenuFacts = {
  billing: { manage: boolean; usage: boolean } | null
  organisation: boolean
  teamDanger: boolean
  failedRuns: number
}

type AdminNavViewer = {
  billingAvailable: boolean
  canManageBilling: boolean
  canReadTeamUsage: boolean
  isAdmin: boolean
  isOwner: boolean
  isSuperAdmin: boolean
  isSafeguardingReviewer: boolean
  canManageOrganization: boolean
  canSeeTeamDanger: boolean
  isUoaSession: boolean
}

type AdminGroupId =
  | 'agents' | 'workflows' | 'computers' | 'finance' | 'billing' | 'security'
  | 'connections' | 'preferences' | 'appearance' | 'people' | 'enterprise'
  | 'models' | 'clients' | 'phoneNumbers' | 'emailAddresses' | 'advanced' | 'superUsers'

type AdminNavItem = {
  path: string
  visibleTo?: (viewer: AdminNavViewer) => boolean
}

type AdminNavGroup = {
  id: AdminGroupId
  icon: string
  homeSearch?: string
  visibleTo?: (viewer: AdminNavViewer) => boolean
  items: readonly AdminNavItem[]
}

const NOTHING: AdminMenuFacts = { billing: null, organisation: false, teamDanger: false, failedRuns: 0 }
const FAILED_RUNS = '/api/v1/workflows/workflow-runs?status=failed&countOnly=true'
const SUPER_USERS_PATH = '/admin/advanced/super-users'

const ownerOrAdmin = ({ isAdmin, isOwner }: AdminNavViewer): boolean => isOwner || isAdmin

const ADMIN_GROUPS: readonly AdminNavGroup[] = [
  {
    id: 'agents', icon: 'person',
    items: [
      { path: '/admin/agents' },
      { path: '/admin/site-agents', visibleTo: ownerOrAdmin },
      { path: '/admin/agent-store' },
    ],
  },
  { id: 'workflows', icon: 'automations', homeSearch: '?tab=workflows', items: [{ path: '/admin/automations' }] },
  { id: 'computers', icon: 'computer', items: [{ path: '/admin/computers' }] },
  { id: 'finance', icon: 'credits', items: [{ path: '/admin/finance' }] },
  {
    id: 'billing', icon: 'credits',
    items: [
      { path: '/admin/billing', visibleTo: viewer => viewer.canManageBilling || viewer.canReadTeamUsage },
      { path: '/admin/usage', visibleTo: viewer => ownerOrAdmin(viewer) || viewer.canManageBilling },
    ],
  },
  { id: 'security', icon: 'security', items: [{ path: '/admin/security' }] },
  {
    id: 'connections', icon: 'apps',
    items: [
      { path: '/admin/apps' },
      { path: '/admin/personal/google' },
      { path: '/admin/personal/accounts' },
      { path: '/admin/connections', visibleTo: ownerOrAdmin },
    ],
  },
  {
    id: 'preferences', icon: 'settings',
    items: [
      { path: '/admin/personal/profile' },
      { path: '/admin/personal/notifications' },
      { path: '/admin/personal/status' },
    ],
  },
  { id: 'appearance', icon: 'appearance', items: [{ path: '/admin/personal/appearance' }] },
  {
    id: 'people', icon: 'users',
    items: [
      {
        path: '/admin/people',
        visibleTo: ({ canManageOrganization, isAdmin, isOwner, isUoaSession }) =>
          isUoaSession || isOwner || isAdmin || canManageOrganization,
      },
      {
        path: '/admin/overview',
        visibleTo: ({ canManageOrganization, isAdmin, isOwner }) =>
          isOwner || isAdmin || canManageOrganization,
      },
      { path: '/admin/teams' },
      { path: '/admin/organisation', visibleTo: ({ canManageOrganization }) => canManageOrganization },
    ],
  },
  {
    id: 'enterprise', icon: 'organisation',
    items: [{ path: '/admin/enterprise', visibleTo: ({ canManageOrganization, isUoaSession }) =>
      canManageOrganization && isUoaSession }],
  },
  { id: 'models', icon: 'aiModels', items: [{ path: '/admin/models' }] },
  {
    id: 'clients', icon: 'channel',
    items: [
      { path: '/comms/accounts' },
      { path: '/comms/saved-replies' },
      { path: '/comms/email-tracking' },
      { path: '/comms/crm-settings' },
      { path: '/comms/sales-lifecycle' },
      { path: '/comms/translation-settings' },
    ],
  },
  { id: 'phoneNumbers', icon: 'phone', items: [{ path: '/admin/phone-numbers', visibleTo: ownerOrAdmin }] },
  { id: 'emailAddresses', icon: 'mail', items: [{ path: '/admin/email-addresses' }] },
  {
    id: 'advanced', icon: 'sliders',
    items: [{
      path: '/admin/advanced/tools',
      visibleTo: viewer => ownerOrAdmin(viewer) || viewer.isSuperAdmin || viewer.canSeeTeamDanger,
    }],
  },
  {
    id: 'superUsers', icon: 'shieldCheck',
    visibleTo: ({ isSuperAdmin }) => isSuperAdmin,
    items: [
      { path: SUPER_USERS_PATH, visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/skills', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/access-rules', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/browsers', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/pricing', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/models', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/model-profiles', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/telemetry', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/announcements', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/health', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/tool-feedback', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/agent-templates', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/agent-store-review', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      {
        path: '/admin/advanced/safeguarding',
        visibleTo: ({ isSuperAdmin, isSafeguardingReviewer }) => isSuperAdmin && isSafeguardingReviewer,
      },
      { path: '/admin/advanced/push', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
      { path: '/admin/advanced/debug', visibleTo: ({ isSuperAdmin }) => isSuperAdmin },
    ],
  },
]

const isRefusal = (error: unknown): boolean => typeof error === 'object' && error !== null
  && 'status' in error && (error.status === 403 || error.status === 404)

const pathOf = (address: string | null): string => address?.split(/[?#]/, 1)[0] ?? ''

const itemMatches = (path: string, pathname: string): boolean =>
  pathname === path || pathname.startsWith(`${path}/`)
  || (path === '/admin/computers'
    && (pathname === '/admin/personal/computers' || pathname.startsWith('/admin/personal/computers/')))

const viewerFor = (input: MenuInput, facts: AdminMenuFacts): AdminNavViewer => ({
  billingAvailable: facts.billing !== null,
  canManageBilling: facts.billing?.manage === true,
  canReadTeamUsage: facts.billing?.usage === true,
  canManageOrganization: facts.organisation,
  canSeeTeamDanger: facts.teamDanger,
  isAdmin: input.me.user.roleIds.includes('admin'),
  isOwner: input.me.user.roleIds.includes('owner'),
  isSuperAdmin: input.me.user.superAdmin,
  isSafeguardingReviewer: input.me.user.superAdmin && input.me.user.safeguardingReviewer === true,
  isUoaSession: input.me.auth.providerType === 'uoa',
})

const readAdminFacts = async (
  get: MenuRead, input: MenuInput, previous: AdminMenuFacts = NOTHING,
): Promise<AdminMenuFacts> => {
  let answered = false
  let failure: unknown
  const ask = async <Fact>(
    request: Promise<unknown>, take: (answer: unknown) => Fact, refused: Fact, kept: Fact,
  ): Promise<Fact> => {
    try {
      const fact = take(await request)
      answered = true
      return fact
    } catch (error) {
      if (isRefusal(error)) {
        answered = true
        return refused
      }
      failure ??= error
      return kept
    }
  }
  const { teamId } = input.me.context
  const [billing, organisation, teamDanger, failedRuns] = await Promise.all([
    ask<AdminMenuFacts['billing']>(get('/api/v1/billing-platform/billing/capability'), answer => {
      const data = fieldsOf(answer)
      return { manage: data.canManageBilling === true, usage: data.canReadTeamUsage === true }
    }, null, previous.billing),
    ask(get('/api/v1/identity/organizations/current'),
      answer => fieldsOf(fieldsOf(answer).administration).status === 'allowed', false, previous.organisation),
    input.me.auth.providerType === 'uoa' && teamId
      ? ask(get(`/api/v1/identity/teams/${encodeURIComponent(teamId)}/archive/access`),
        answer => fieldsOf(answer).visible === true, false, previous.teamDanger)
      : false,
    get.total
      ? ask(get.total(FAILED_RUNS), answer => typeof answer === 'number' ? answer : 0, 0, previous.failedRuns)
      : 0,
  ])
  if (!answered) throw failure
  return { billing, organisation, teamDanger, failedRuns }
}

/** The Admin list, read directly from the API with no web bundle dependency. */
export const adminMenu = defineMenu<AdminMenuFacts>({
  id: 'admin',
  root: '/admin',
  read: readAdminFacts,
  draw: (facts, input) => {
    const data = facts ?? NOTHING
    const viewer = viewerFor(input, data)
    const pathname = pathOf(input.current)
    const entries: MenuEntry[] = []
    for (const group of ADMIN_GROUPS) {
      const visible = group.visibleTo
        ? group.visibleTo(viewer)
        : group.items.some(item => item.visibleTo?.(viewer) ?? true)
      if (!visible) continue
      const home = group.items.find(item => item.visibleTo?.(viewer) ?? true)
      if (!home) continue
      const label = input.copy.admin.groups[group.id]
      const address = `${home.path}${group.homeSearch ?? ''}`
      const selected = group.items.some(item => itemMatches(item.path, pathname))
      const badge = group.id === 'workflows' && data.failedRuns > 0
        ? {
          badge: String(data.failedRuns),
          badgeLabel: fill(input.copy.admin.failedWorkflowRuns, { total: data.failedRuns }),
        }
        : {}
      entries.push({
        id: `admin-home-${group.id}`,
        kind: 'row',
        depth: 0,
        title: label,
        icon: group.icon,
        ...badge,
        ...(selected ? { selected: true } : {}),
        commands: [{ id: `open:${address}`, label, role: 'select', disabled: false }],
      })
    }
    return { id: 'admin', label: input.copy.admin.title, entries }
  },
})

type SettingsKey = 'profile' | 'notifications' | 'appearance' | 'homeWidgets' | 'status' | 'google' | 'accounts' | 'computers' | 'security'

interface SettingsRow {
  path: string
  key: SettingsKey
  icon?: string
  mark?: string
  hideForGuest?: boolean
  /** Only where the app puts widgets on the Home Screen. */
  homeWidgets?: true
}

const SETTINGS_ROWS: readonly SettingsRow[] = [
  { path: '/settings/profile', key: 'profile', icon: 'person' },
  { path: '/settings/notifications', key: 'notifications', icon: 'notifications' },
  { path: '/settings/appearance', key: 'appearance', icon: 'appearance' },
  { path: '/settings/home-widgets', key: 'homeWidgets', icon: 'dashboard', homeWidgets: true },
  { path: '/settings/status', key: 'status', icon: 'smile' },
  { path: '/settings/google', key: 'google', mark: 'google', hideForGuest: true },
  { path: '/settings/accounts', key: 'accounts', icon: 'connections', hideForGuest: true },
  { path: '/settings/computers', key: 'computers', icon: 'computer', hideForGuest: true },
  { path: '/settings/security', key: 'security', icon: 'security' },
]

/** Your settings list, read directly from the signed-in person's standing. */
export const settingsMenu = (device: { homeWidgets: boolean }) => defineMenu<null>({
  id: 'settings',
  root: '/settings',
  read: () => Promise.resolve(null),
  draw: (_nothing, input) => {
    const guest = input.me.context.standing === 'guest'
    const pathname = pathOf(input.current)
    const entries: MenuEntry[] = SETTINGS_ROWS
      .filter(row => !(guest && row.hideForGuest) && (device.homeWidgets || !row.homeWidgets))
      .map(row => {
        const label = input.copy.yourSettings.items[row.key]
        const selected = pathname === row.path || pathname.startsWith(`${row.path}/`)
        return {
          id: row.path,
          kind: 'row',
          depth: 0,
          title: label,
          ...(row.icon ? { icon: row.icon } : {}),
          ...(row.mark ? { mark: row.mark } : {}),
          ...(selected ? { selected: true } : {}),
          commands: [{ id: `open:${row.path}`, label, role: 'select', disabled: false }],
        }
      })
    return { id: 'settings', label: input.copy.yourSettings.title, entries }
  },
})
