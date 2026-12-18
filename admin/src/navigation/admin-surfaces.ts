import type { Surface } from './page-types'
import {
  toAdmin,
  toAgentStore,
  toAgents,
  toApps,
  toAutomations,
  toComputerSessions,
  toComputers,
  toChannels,
} from './surface-parents'

// The Admin section: `/admin` is its root — on a phone the sidebar list is the
// page, on a wider layout the route forwards to Agents — and the first sidebar
// group, Agents, is everyone's: Agents, Apps, Computers and Automations. The
// organisation's administration is the next file's
// (`admin-organisation-surfaces.ts`); `/alerts` and `/feedback` close this one,
// because they are reached from every section and belong to none of its groups.
export const createAdminSurfaces = (adminRoot: string): Surface[] => [
  {
    contextualList: true,
    depth: 0,
    pattern: /^\/admin$/,
    root: adminRoot,
    section: 'admin',
    type: 'root',
  },

  {
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `agent-communication-history:${match[1]}`,
    keyScope: () => 'agent-communication-history',
    parent: 'origin',
    parentOf: toChannels,
    pattern: /^\/admin\/agents\/([^/]+)\/communications$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `agent-communication:${match[1]}:${match[2]}`,
    keyScope: () => 'agent-communication',
    parent: 'origin',
    parentOf: (match) => ({ label: 'Back to conversations', pathname: `/admin/agents/${match[1]}/communications` }),
    pattern: /^\/admin\/agents\/([^/]+)\/communications\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },

  // ── Agents ───────────────────────────────────────────────────────────────
  {
    fillsViewport: true,
    depth: 1,
    intent: { state: ['scope'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/agents$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true, depth: 1, parentOf: toAdmin,
    pattern: /^\/admin\/site-agents$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    depth: 2, identityOf: () => 'site-agent:new', keyScope: () => 'site-agent-new',
    parentOf: () => ({ label: 'Back to site agents', pathname: '/admin/site-agents' }),
    pattern: /^\/admin\/site-agents\/new$/, root: adminRoot, section: 'admin', type: 'flow',
  },
  {
    depth: 2, identityOf: (match) => `site-agent:${match[1]}`, keyScope: () => 'site-agent',
    parentOf: () => ({ label: 'Back to site agents', pathname: '/admin/site-agents' }),
    pattern: /^\/admin\/site-agents\/(?!new$)([^/]+)$/, root: adminRoot, section: 'admin', type: 'detail',
  },
  {
    // New agent: the agent page before there is an agent. A Flow that returns
    // to wherever it was opened (the Create menu, a channel, the workflow
    // designer), so the page owns its Back; `mode` is Create or Configure.
    depth: 2,
    identityOf: () => 'agent:new',
    keyScope: () => 'agent-new',
    intent: { state: ['mode'] },
    parentOf: toAgents,
    pattern: /^\/admin\/agents\/new$/,
    root: adminRoot,
    section: 'admin',
    type: 'flow',
  },
  {
    // Depth 3 under the agent: Back lands on the owner of this mailbox, and a
    // conversation query survives a reload.
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `agent-mailbox:${match[1]}`,
    intent: { state: ['conversation', 'mailboxFilter'] },
    keyScope: () => 'agent-mailbox',
    parentOf: (match) => ({
      label: 'Back to agent',
      pathname: `/admin/agents/${match[1]}`,
    }),
    pattern: /^\/admin\/agents\/([^/]+)\/mailbox$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `agent-todo:${match[1]}:${match[2]}`,
    intent: { state: ['tab', 'cursor', 'direction', 'page', 'limit'] },
    keyScope: () => 'agent-todo',
    parentOf: (match) => ({ label: 'Back to to-dos', pathname: `/admin/agents/${match[1]}` }),
    pattern: /^\/admin\/agents\/([^/]+)\/todos\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `agent-todo-template:${match[1]}:${match[2]}`,
    intent: { state: ['tab', 'cursor', 'direction', 'page', 'limit'] },
    keyScope: () => 'agent-todo-template',
    parentOf: (match) => ({ label: 'Back to to-dos', pathname: `/admin/agents/${match[1]}` }),
    pattern: /^\/admin\/agents\/([^/]+)\/todo-templates\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },
  {
    // Publishing an agent to the Agent Store: a Flow over the agent's page.
    // Which step shows is the server's; `item` and `show` are step 2's.
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `agent-publish:${match[1]}`,
    intent: { state: ['item', 'show'] },
    keyScope: () => 'agent-publish',
    parentOf: (match) => ({ label: 'Back to agent', pathname: `/admin/agents/${match[1]}` }),
    pattern: /^\/admin\/agents\/([^/]+)\/publish$/,
    root: adminRoot,
    section: 'admin',
    type: 'flow',
  },
  {
    // `new` is the creation flow above, never an agent id. The six tabs are
    // `?tab=`; the Instructions tab's document workspace keeps its own view.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `agent:${match[1]}`,
    keyScope: () => 'agent',
    intent: { state: ['tab', 'view', 'sort', 'folder', 'cursor', 'direction', 'page', 'limit'] },
    parentOf: toAgents,
    pattern: /^\/admin\/agents\/(?!new$)([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },

  // ── Agent Store ──────────────────────────────────────────────────────────
  {
    // Browse and Yours are `?view=`; Browse keeps its `?audience=`. Not under
    // `/admin/agents/`, so the menu lights Agent Store rather than Agents.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['view', 'audience', 'install'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/agent-store$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One listing. `?add=true` opens the add dialog once and is consumed.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `agent-listing:${match[1]}`,
    keyScope: () => 'agent-listing',
    intent: { consume: ['add'], state: ['tab', 'group', 'item', 'install'] },
    parentOf: toAgentStore,
    pattern: /^\/admin\/agent-store\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },

  // ── Apps ─────────────────────────────────────────────────────────────────
  {
    // Two tiers, `?tier=integrations|all`; All apps keeps its `?filter=`.
    fillsViewport: true,
    depth: 1,
    intent: { state: ['tier', 'filter'] },
    parentOf: toAdmin,
    pattern: /^\/admin\/apps$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `app:${match[1]}`,
    keyScope: () => 'app',
    intent: { consume: ['connect'], state: ['tab'] },
    parentOf: toApps,
    pattern: /^\/admin\/apps\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'nested',
  },

  {
    // One integration (Google Workspace, Slack, Jira, …): every way it can be
    // connected and its accounts, pushed from the Apps catalogue's shelf.
    // `integrations` is never an app's slug: the app row above takes one
    // segment, this one two.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `integration:${match[1]}`,
    keyScope: () => 'integration',
    parentOf: toApps,
    pattern: /^\/admin\/apps\/integrations\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },

  // ── Computers ────────────────────────────────────────────────────────────
  {
    // The pairing doorways (`?create=`, a project's `scopeProjectId`, the
    // pairing `code` Nessie Computer's own link carries, a review link's
    // `#confirmationToken=`) are one-shot; a prepared change it is showing is
    // state, not history.
    fillsViewport: true,
    depth: 1,
    intent: {
      consume: ['create', 'scopeProjectId', 'code'],
      hash: ['confirmationToken'],
      state: ['accessChange', 'promotion'],
    },
    parentOf: toAdmin,
    pattern: /^\/admin\/computers$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2,
    identityOf: () => 'computer-sessions',
    keyScope: () => 'computer-sessions',
    parentOf: toComputers,
    pattern: /^\/admin\/computers\/sessions$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 3,
    identityOf: (match) => `computer-session:${match[1]}:${match[2]}`,
    keyScope: () => 'computer-session',
    parentOf: toComputerSessions,
    pattern: /^\/admin\/computers\/([^/]+)\/sessions\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    // One paired machine, pushed from the Computers table. `sessions` is the
    // list above, never a machine id.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `computer:${match[1]}`,
    intent: { state: ['tab'] },
    keyScope: () => 'computer',
    parentOf: toComputers,
    pattern: /^\/admin\/computers\/(?!sessions$)([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },

  // ── Automations ──────────────────────────────────────────────────────────
  {
    // One page, three tabs: Schedules and triggers, Batch jobs, Workflows. Each
    // tab keeps the filters and selections it had as a page of its own; the
    // workflow browser's column stages are state, not routes.
    fillsViewport: true,
    depth: 1,
    intent: {
      state: [
        'tab', 'status', 'search', 'type', 'agent', 'project', 'trigger',
        'template', 'installation', 'run', 'failedRuns',
      ],
    },
    parentOf: toAdmin,
    pattern: /^\/admin\/automations$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `trigger:${match[1]}`,
    keyScope: () => 'trigger',
    parentOf: toAutomations,
    pattern: /^\/admin\/automations\/triggers\/([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    depth: 2,
    identityOf: () => 'task-set:new',
    intent: { state: ['sourcePageId', 'sourceVersionId', 'format'] },
    keyScope: () => 'task-set-create',
    parentOf: toAutomations,
    pattern: /^\/admin\/automations\/batch-jobs\/new$/,
    root: adminRoot,
    section: 'admin',
    type: 'flow',
  },
  {
    // `new` is the creation flow above, never a batch job's id.
    fillsViewport: true,
    depth: 2,
    identityOf: (match) => `task-set:${match[1]}`,
    intent: { state: ['item'] },
    keyScope: () => 'task-set',
    parentOf: toAutomations,
    pattern: /^\/admin\/automations\/batch-jobs\/(?!new$)([^/]+)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
  {
    depth: 2,
    identityOf: (match) => `workflow-designer:${match[1] ?? 'new'}`,
    keyScope: () => 'workflow-designer',
    intent: { state: ['schema', 'ticket', 'view'] },
    parentOf: toAutomations,
    pattern: /^\/admin\/automations\/workflows\/designer(?:\/([^/]+))?$/,
    root: adminRoot,
    section: 'admin',
    type: 'flow',
  },

  // ── Reached from every section ───────────────────────────────────────────
  {
    // The bell and the account menu open these from anywhere, so Back returns
    // to the reader's origin and falls back to Admin on a cold deep link.
    fillsViewport: true,
    depth: 1,
    parent: 'origin',
    parentOf: toAdmin,
    pattern: /^\/(?:alerts|feedback|news)$/,
    root: adminRoot,
    section: 'admin',
    type: 'detail',
  },
]
