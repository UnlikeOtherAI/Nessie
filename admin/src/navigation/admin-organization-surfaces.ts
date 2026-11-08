import type { Surface } from './page-types'
import {
  toAdmin,
  toAgentStoreReview,
  toCompanyConnections,
  toModels,
  toOrganizationSecurity,
  toTeams,
  toToolRegistry,
  toSuperUsers,
} from './surface-parents'

// The Admin section's second and third sidebar groups: the organisation's
// administration (Overview, People, Teams, Organisation, AI models, Company
// connections, Keys, Usage and limits, Credits and billing, Security) and the
// collapsed Advanced group (Tool registry, Access rules, Announcements, Model
// pricing, Telemetry, System health, Mobile push setup, Session debug). Every
// page is one step in from Admin; the ones that open a record push one step
// further.
export const createAdminOrganizationSurfaces = (adminRoot: string): Surface[] => [
  {
    fillsViewport: true, depth: 3, parentOf: toSuperUsers,
    intent: { state: ['category', 'cursor', 'direction', 'page', 'limit', 'trail', 'scope'] },
    pattern: /^\/admin\/advanced\/skills$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    fillsViewport: true, depth: 4, identityOf: (match) => `platform-skill:${match[1]}`,
    keyScope: () => 'platform-skill', intent: { state: ['folder', 'edit', 'title'] },
    parentOf: () => ({ label: 'Skills', pathname: '/admin/advanced/skills' }),
    pattern: /^\/admin\/advanced\/skills\/([^/]+)$/, root: adminRoot, section: 'admin', type: 'nested',
  },
  {
    fillsViewport: true, depth: 5, identityOf: (match) => `platform-skill-page:${match[1]}:${match[2]}`,
    keyScope: () => 'platform-skill-page', parent: 'origin',
    intent: { state: ['edit', 'history', 'historycursor', 'historypage', 'historylimit', 'historyscope', 'historytrail'] },
    parentOf: (match) => ({ label: 'Skills', pathname: `/admin/advanced/skills/${match[1]}` }),
    pattern: /^\/admin\/advanced\/skills\/([^/]+)\/pages\/([^/]+)$/,
    root: adminRoot, section: 'admin', type: 'nested',
  },
  {
    // What needs a decision, each row a doorway into the page that acts on it.
    // The Organisation group's first row, never Admin's landing.
    fillsViewport: true,
    depth: 1,
    parentOf: toAdmin,
    pattern: /^\/admin\/overview$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One roster behind the scope switch — the organisation, or a team the
    // viewer is in — with the roster's own status strip and the automatic
    // team access rule a health alert points at.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['scope', 'tab', 'automaticMembershipRule'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/people$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    parentOf: toAdmin,
    pattern: /^\/admin\/teams$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One team, pushed from the Teams list. Its two sections, General and
    // Overrides, are a tab strip; what the team overrides is changed on the
    // Organisation pages at its scope, which its rows open.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `team:${match[1]}`,
    intent: { state: ['tab'] },
    keyScope: () => 'team',
    parentOf: toTeams,
    pattern: /^\/admin\/teams\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // Every organisation page shares one screen identity, so page A → page B
    // swaps in place. These three are one page per concern behind the scope
    // switch (`?scope=organisation|team:<id>`): AI models with its catalogue
    // filters (`modelProvider`, never the `provider` Connected accounts
    // consumes), and Keys with its status strip.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['scope', 'status', 'model', 'modelProvider'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/(?:models|connections|keys)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // Simple choices, pushed from AI models at one scope: the ladder people
    // pick from instead of model names. Back returns to the scope it came from.
    fillsViewport: true,
    depth: 2,
    intent: { state: ['scope'] },
    parentOf: toModels,
    pattern: /^\/admin\/models\/choices$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // Model profiles, pushed from AI models: the organisation's named models
    // for kinds of work, with their approval.
    fillsViewport: true,
    depth: 2,
    parentOf: toModels,
    pattern: /^\/admin\/models\/profiles$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One company or team account — a shared mailbox, a cloud browser
    // account — pushed from Company connections: the same account page a
    // person's own account has under Your settings.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `company-account:${match[1]}`,
    keyScope: () => 'company-account',
    parentOf: toCompanyConnections,
    pattern: /^\/admin\/connections\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 1,
    intent: { state: ['tab'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/organisation$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // Usage and limits: its usage breaks down by team, agent or person for a
    // week, month or year, and both choices are linkable.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['by', 'period'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/usage$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // Security: its tab, and the audit log's filters — who, what, whether it
    // worked, from and to (a day each), and a team or a project — so a
    // filtered trail is an address an entry's doorways can write.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['tab', 'actor', 'action', 'outcome', 'from', 'to', 'team', 'project'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/security$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One audit entry, pushed from a row of the trail.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `audit-entry:${match[1]}`,
    keyScope: () => 'audit-entry',
    parentOf: toOrganizationSecurity,
    pattern: /^\/admin\/security\/audit\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // The billing service sends a checkout back here with its outcome, and a new organisation whose billing
    // region could not be set lands here once to choose it.
    fillsViewport: true,
    depth: 1,
    intent: { consume: ['uoa_billing', 'billing_region'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/billing$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2,
    identityOf: () => 'billing-cycles',
    keyScope: () => 'billing-cycles',
    parentOf: () => ({ pathname: '/admin/billing', label: 'Credits and billing' }),
    pattern: /^\/admin\/billing\/cycles$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2,
    identityOf: () => 'billing-invoices',
    keyScope: () => 'billing-invoices',
    parentOf: () => ({ pathname: '/admin/billing', label: 'Credits and billing' }),
    pattern: /^\/admin\/billing\/invoices$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One program signed in as somebody, pushed from Security's list.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `paired-agent:${match[1]}`,
    keyScope: () => 'paired-agent',
    parentOf: toOrganizationSecurity,
    pattern: /^\/admin\/security\/programs\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },

  {
    fillsViewport: true, depth: 3, parentOf: toSuperUsers,
    intent: { state: ['query', 'tool', 'status', 'sort', 'page', 'limit', 'similarTo'] },
    pattern: /^\/admin\/advanced\/tool-feedback$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    fillsViewport: true, depth: 4, identityOf: (match) => `tool-feedback:${match[1]}`,
    keyScope: () => 'tool-feedback',
    parentOf: () => ({ label: 'System tool feedback', pathname: '/admin/advanced/tool-feedback' }),
    pattern: /^\/admin\/advanced\/tool-feedback\/([^/]+)$/, root: adminRoot, section: 'admin', type: 'nested',
  },
  {
    fillsViewport: true, depth: 2, parentOf: toToolRegistry,
    pattern: /^\/admin\/advanced\/super-users$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  // ── Advanced ─────────────────────────────────────────────────────────────
  {
    fillsViewport: true,
    depth: 1,
    intent: { state: ['status', 'source', 'search', 'instance', 'deepWaterInstance'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/advanced\/tools$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One tool, pushed from the Tool registry.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `tool:${match[1]}`,
    keyScope: () => 'tool',
    parentOf: toToolRegistry,
    pattern: /^\/admin\/advanced\/tools\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 3,
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/(?:access-rules|announcements|pricing|model-levels|health|push|debug)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // Public submissions to the Agent Store, for super-admins: waiting or decided.
    fillsViewport: true,
    depth: 3,
    intent: { state: ['status'] },
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/agent-store-review$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One submission, read as an installer will see it.
    fillsViewport: true,
    depth: 4,
    identityOf: (match) => `agent-store-submission:${match[1]}`,
    intent: { state: ['tab', 'group', 'item'] },
    keyScope: () => 'agent-store-submission',
    parentOf: toAgentStoreReview,
    pattern: /^\/admin\/advanced\/agent-store-review\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    // Telemetry: the token breakdown and the connection calls each break down
    // by a strip of their own.
    fillsViewport: true,
    depth: 3,
    intent: { state: ['by', 'connectorBy'] },
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/telemetry$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
]
