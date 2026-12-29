import type { Surface } from './page-types'
import {
  toAdmin,
  toAgentStoreReview,
  toAgentTemplates,
  toCompanyConnections,
  toOrganizationSecurity,
  toTeams,
  toToolRegistry,
  toPeople,
  toSafeguarding,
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
    depth: 0, pattern: /^\/admin\/organization$/,
    root: adminRoot, section: 'admin', type: 'redirect',
  },
  {
    fillsViewport: true, depth: 1, parentOf: toAdmin,
    pattern: /^\/admin\/enterprise$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    fillsViewport: true, depth: 1, parent: 'origin', parentOf: toAdmin,
    intent: { state: ['section', 'tab', 'proposal', 'ratePage', 'rateFrom', 'rateTo', 'rateDate', 'add'], consume: ['bankReturn'] },
    pattern: /^\/admin\/finance$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    fillsViewport: true, depth: 2, parentOf: toSuperUsers,
    intent: { state: ['category', 'cursor', 'direction', 'page', 'limit', 'trail', 'scope'] },
    pattern: /^\/admin\/advanced\/skills$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    fillsViewport: true, depth: 3, identityOf: (match) => `platform-skill:${match[1]}`,
    keyScope: () => 'platform-skill', intent: { state: ['folder', 'edit', 'title'] },
    parentOf: () => ({ label: 'Skills', pathname: '/admin/advanced/skills' }),
    pattern: /^\/admin\/advanced\/skills\/([^/]+)$/, root: adminRoot, section: 'admin', type: 'nested',
  },
  {
    fillsViewport: true, depth: 4, identityOf: (match) => `platform-skill-page:${match[1]}:${match[2]}`,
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
    // The working team's roster, with its own status strip, the organisation's
    // whole roster as one more tab for whoever administers it (and that tab's
    // `status`), and the automatic team access rule a health alert points at.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['tab', 'status', 'automaticMembershipRule'] },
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
    // One team, pushed from the Teams list. Its sections, General and
    // Overrides, are a tab strip; what the working team overrides is changed
    // on the Organisation pages, which its rows open.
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
    // swaps in place. Each of these three is one page for the organisation
    // and the working team together: AI models with where its models may
    // run, and Keys with its status strip.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['status'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/(?:models|connections|keys)$/,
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
    intent: { state: ['tab', 'status', 'actor', 'action', 'outcome', 'from', 'to', 'team', 'project'] },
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
    parentOf: () => toOrganizationSecurity('audit'),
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
    parentOf: () => toOrganizationSecurity('programs'),
    pattern: /^\/admin\/security\/programs\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },

  {
    fillsViewport: true, depth: 2, parentOf: toSuperUsers,
    intent: { state: ['query', 'tool', 'status', 'sort', 'page', 'limit', 'similarTo'] },
    pattern: /^\/admin\/advanced\/tool-feedback$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    fillsViewport: true, depth: 3, identityOf: (match) => `tool-feedback:${match[1]}`,
    keyScope: () => 'tool-feedback',
    parentOf: () => ({ label: 'System tool feedback', pathname: '/admin/advanced/tool-feedback' }),
    pattern: /^\/admin\/advanced\/tool-feedback\/([^/]+)$/, root: adminRoot, section: 'admin', type: 'nested',
  },
  {
    fillsViewport: true, depth: 1, parentOf: toAdmin,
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
    depth: 2,
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/(?:access-rules|announcements|pricing|model-profiles|health|push|debug|browsers)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // The installation's plan: a tab per residency, then every model there is,
    // with its search and page in the address.
    fillsViewport: true,
    depth: 2,
    intent: { state: ['tab', 'model', 'page', 'limit'] },
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/models$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // Safeguarding cases, for super users who hold the safeguarding flag: open or decided.
    fillsViewport: true,
    depth: 2,
    intent: { state: ['status'] },
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/safeguarding$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // The agents Nessie offers every team, for super-admins.
    fillsViewport: true,
    depth: 2,
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/agent-templates$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One case: its conversation, its decision and who did what.
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `safeguarding-case:${match[1]}`,
    keyScope: () => 'safeguarding-case',
    parentOf: toSafeguarding,
    pattern: /^\/admin\/advanced\/safeguarding\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    // One template: its team, its store text, its safety check and what would change.
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `agent-template:${match[1]}`,
    intent: { state: ['tab'] },
    keyScope: () => 'agent-template',
    parentOf: toAgentTemplates,
    pattern: /^\/admin\/advanced\/agent-templates\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    // A supervised member's conversations, opened at one: where a supervisor's alert leads.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `supervised-conversations:${match[1]}`,
    intent: { state: ['conversation'] },
    keyScope: () => 'supervised-conversations',
    parentOf: toPeople,
    pattern: /^\/admin\/people\/([^/]+)\/conversations$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    // One agent of a template, or the form that adds one.
    fillsViewport: true,
    depth: 4,
    identityOf: (match) => `agent-template-agent:${match[1]}:${match[2] ?? 'new'}`,
    keyScope: () => 'agent-template-agent',
    parentOf: (match) => ({
      label: 'Back',
      pathname: `/admin/advanced/agent-templates/${match[1]}`,
    }),
    pattern: /^\/admin\/advanced\/agent-templates\/([^/]+)\/(?:add-agent|agents\/([^/]+))$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    // Public submissions to the Agent Store, for super-admins: waiting or decided.
    fillsViewport: true,
    depth: 2,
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
    depth: 3,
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
    depth: 2,
    intent: { state: ['by', 'connectorBy'] },
    parentOf: toSuperUsers,
    pattern: /^\/admin\/advanced\/telemetry$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
]
