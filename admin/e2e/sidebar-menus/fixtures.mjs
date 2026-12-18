// The real admin, with only its HTTP boundary answered from here. One
// organisation holding every kind of row the six menus draw, so a capture
// before a change and a capture after it are looking at the same things:
//
//   Channels   Threads, Unread, Starred (a channel, a person, a project and
//              its channel), two projects (one with channels, one empty),
//              shared channels (one locked, one unread), and Direct messages:
//              the Personal Assistant, the viewer, two agents (one with
//              conversations), a person and a group.
//   Projects   the same projects with their sections, two boards, and
//              Delivery's documents (a folder with a draft in it, and a
//              document) under Docs while its Docs tab is in Tree view.
//   Admin      every group, as an owner, with failed runs on Automations.
//   Clients    Inbox's views, two teams, two accounts, Mailboxes, Settings.
//   Documents  My documents with a folder inside a folder, a project's
//              space, a shared space and an agent's.
//
// Nothing here is a second implementation of the product: the router, the
// shell, the facades and every component run unchanged in Chromium.

import { shellRead } from '../read-cache/shell-reads.mjs'
import { inboxUnread } from './inbox-unread.mjs'

const uuid = (n) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`
const at = '2026-09-20T08:00:00.000Z'
// Rows are ordered by `createdAt`, so each record's is derived from its number.
const stamp = (n) => new Date(Date.parse(at) + n * 60_000).toISOString()
// A Direct message is listed while something was said in the last fortnight.
const recently = new Date(Date.now() - 60 * 60 * 1000).toISOString()

export const ids = {
  org: uuid(1), team: uuid(2), billingTeam: uuid(3), user: uuid(4), jakub: uuid(5), maya: uuid(6),
  delivery: uuid(10), website: uuid(11), research: uuid(12), shared: uuid(13),
  general: uuid(20), designReview: uuid(21), leadership: uuid(22), findings: uuid(23),
  announcements: uuid(24), exec: uuid(25), watercooler: uuid(26),
  paDm: uuid(30), ctoDm: uuid(31), designerDm: uuid(32), jakubDm: uuid(33), selfDm: uuid(34),
  groupDm: uuid(35), agentGroupDm: uuid(36),
  pa: uuid(40), cto: uuid(41), designer: uuid(42),
  deliveryBoard: uuid(50), sprintBoard: uuid(51), websiteBoard: uuid(52), researchBoard: uuid(53),
  myDocuments: uuid(60), deliveryDocuments: uuid(61), researchDocuments: uuid(62),
  ctoDocuments: uuid(63), handbook: uuid(64),
  contracts: uuid(70), contracts2026: uuid(71), supplier: uuid(72), rates: uuid(73),
  notes: uuid(74), diagram: uuid(75), runbook: uuid(76), onboarding: uuid(77), specs: uuid(78),
  apiSpec: uuid(79),
  supportAccount: uuid(80), whatsappAccount: uuid(81),
}

export const conversationId = (agentId, index) =>
  uuid((agentId === ids.cto ? 100 : 200) + index)

const room = (id, n, label, extra = {}) => ({
  id, defaultThreadId: uuid(1000 + n), label, slug: label.toLowerCase().replace(/\s+/gu, '-'),
  type: 'standard', visibility: 'public', organizationId: ids.org,
  projectId: ids.delivery, projectName: 'Delivery', teamId: ids.team, teamName: 'Product',
  scope: 'project', viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true,
  unreadCount: 0, lastMessageAt: null, createdAt: stamp(n), updatedAt: at, ...extra,
})

const standalone = { projectId: ids.shared, projectName: 'Shared', scope: 'standalone' }
const research = { projectId: ids.research, projectName: 'Research' }

const dm = (id, n, label, extra = {}) => ({
  ...room(id, n, label), slug: null, type: 'dm', visibility: 'private', scope: undefined,
  lastMessageAt: recently, ...extra,
})

export const channels = [
  room(ids.general, 20, 'General'),
  room(ids.designReview, 21, 'Design review', { unreadCount: 3, lastMessageAt: recently }),
  room(ids.leadership, 22, 'Leadership', { visibility: 'protected' }),
  room(ids.findings, 23, 'Findings', research),
  room(ids.announcements, 24, 'Announcements', standalone),
  room(ids.exec, 25, 'Exec', { ...standalone, unreadCount: 2, visibility: 'protected' }),
  room(ids.watercooler, 26, 'Watercooler', standalone),
  dm(ids.paDm, 30, 'Personal Assistant', { systemChannelType: 'personal_assistant' }),
  dm(ids.ctoDm, 31, 'CTO'),
  dm(ids.designerDm, 32, 'Designer', { unreadCount: 1 }),
  dm(ids.jakubDm, 33, 'Jakub Rafaj', { dmUserId: ids.jakub }),
  dm(ids.selfDm, 34, 'Alex Example', { dmUserId: ids.user }),
  dm(ids.groupDm, 35, 'Jakub Rafaj, Maya Chen, Tom Baker', { isGroupDm: true }),
]

const project = (id, n, name, avatarEmoji, channelCount) => ({
  id, organizationId: ids.org, name, avatarEmoji, avatarAttachmentId: null,
  memberCount: 3, channelCount, teamCount: 1, createdAt: stamp(n),
})

export const projects = [
  project(ids.delivery, 10, 'Delivery', '🚚', 3),
  project(ids.website, 11, 'Website', null, 0),
  project(ids.research, 12, 'Research', '🔬', 1),
]

const teams = [
  {
    id: ids.team, name: 'Product', projectId: ids.delivery,
    projectIds: [ids.delivery, ids.website, ids.research], memberCount: 3,
    callProvider: 'jitsi', createdAt: at,
  },
  {
    id: ids.billingTeam, name: 'Billing', projectId: ids.delivery, projectIds: [ids.delivery],
    memberCount: 2, callProvider: 'jitsi', createdAt: at,
  },
]

const agent = (id, name, role, channelIds, extra = {}) => ({
  id, name, role, status: 'idle', visibility: 'team', lastActivityAt: at, todosEnabled: false,
  createdAt: at, updatedAt: at, channelIds, ...extra,
})

const agents = [
  agent(ids.cto, 'CTO', 'Chief technology officer', [ids.ctoDm]),
  agent(ids.designer, 'Designer', 'Product designer', [ids.designerDm]),
]
const personalAssistant = agent(ids.pa, 'Personal Assistant', 'Your assistant', [ids.paDm], {
  agentKind: 'personal_assistant',
})

// The Channels menu's Tree window ("what was said in the last two days, three
// rows at least, fifteen at most") is measured from the real clock, so the
// fixture's conversations are dated from it too: the first six are from the last
// hours and the rest from weeks ago. That is what makes the menu open with six
// rows and offer Load more, rather than every conversation being recent.
const RECENT_CONVERSATIONS = 6
const conversationActivity = (index) => new Date(index < RECENT_CONVERSATIONS
  ? Date.parse(recently) - index * 60_000
  : Date.now() - (10 + index) * 86_400_000).toISOString()

const conversation = (agentId, channelId, label, index, extra = {}) => ({
  id: conversationId(agentId, index), agentId, title: `Conversation ${index + 1}`,
  titleIsDefault: false, source: null, isGeneral: false,
  channel: { id: channelId, label, type: 'dm', systemChannelType: null, projectName: null },
  startedByUserId: ids.user,
  lastActivityAt: conversationActivity(index),
  lastMessagePreview: `Preview ${index + 1}`, unreadCount: 0, activeRun: null, lastRunOutcome: null,
  ticket: null, document: null, createdAt: at, ...extra,
})

const CTO_TITLES = [
  'March invoice review', 'Release checklist for the mobile app', 'Hiring plan',
  'Database migration', 'Incident follow-up', 'Roadmap', 'Vendor shortlist',
  'Security audit follow-up', 'Team offsite plan', 'Cloud cost review', 'Onboarding checklist',
  'Vendor contract renewal', 'API rate limits', 'Postmortem draft', 'Quarterly goals',
  'Support backlog triage', 'Accessibility review', 'Mobile release notes', 'Data retention policy',
  'Interview scorecard',
]
const conversations = {
  [ids.cto]: CTO_TITLES.map((title, index) =>
    conversation(ids.cto, ids.ctoDm, 'CTO', index, {
      title,
      unreadCount: index === 1 ? 2 : 0,
      // One conversation is mid-run, so a run marker on a row would show.
      ...(index === 0 ? {
        activeRun: { id: uuid(9100), status: 'running', startedAt: recently, progressLine: null },
      } : {}),
    })),
  [ids.pa]: ['Plan my week', 'Summarise yesterday'].map((title, index) =>
    conversation(ids.pa, ids.paDm, 'Personal Assistant', index, { title })),
}

const board = (id, projectId, name, extra = {}) => ({
  id, projectId, name, systemNameKey: null, iconEmoji: null, isDefault: true,
  position: 0, filter: { sources: 'all' },
  columns: [{
    id: uuid(Number(id.slice(-4)) + 500), boardId: id, name: 'To do', systemNameKey: null,
    category: 'todo', position: 0, stateBindings: [],
  }],
  ...extra,
})

const boards = {
  [ids.delivery]: [
    board(ids.deliveryBoard, ids.delivery, 'Delivery board'),
    board(ids.sprintBoard, ids.delivery, 'Sprint board', {
      iconEmoji: '🏃', isDefault: false, position: 1, style: 'scrum',
    }),
  ],
  [ids.website]: [board(ids.websiteBoard, ids.website, 'Website board')],
  [ids.research]: [board(ids.researchBoard, ids.research, 'Research board')],
}

// Exported for journeys that answer a sign-in exchange before the first `/api/auth/me`.
export const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
  context: { bootstrapMode: false, organizationId: ids.org, projectId: ids.delivery, teamId: ids.team },
  session: { issuedAt: at, sessionId: uuid(900) },
  user: {
    id: ids.user, displayName: 'Alex Example', email: 'alex@example.test', roleIds: ['owner'],
    superAdmin: false,
    preferences: {
      starred: [
        { type: 'channel', id: ids.watercooler },
        { type: 'project', id: ids.research },
      ],
    },
  },
}

const person = (id, displayName, email, role, channelIds) => ({
  id, displayName, email, role, createdAt: at, updatedAt: at, channelIds,
})

const users = [
  person(ids.user, 'Alex Example', 'alex@example.test', 'owner', channels.map((item) => item.id)),
  person(ids.jakub, 'Jakub Rafaj', 'jakub@example.test', 'member', [ids.jakubDm, ids.groupDm]),
  person(ids.maya, 'Maya Chen', 'maya@example.test', 'member', [ids.groupDm]),
]

const space = (spaceId, name, extra = {}) => ({
  spaceId, name, canWrite: true, canManageAccess: true, visibility: 'team', writeRestricted: false,
  ownerAgentId: null, projectId: ids.delivery, projectName: null, updatedAt: at, ...extra,
})

const knowledgeRoot = {
  myDocuments: space(ids.myDocuments, 'My documents', { visibility: 'private' }),
  projects: [
    {
      projectId: ids.delivery, projectName: 'Delivery',
      space: space(ids.deliveryDocuments, 'Delivery', { projectName: 'Delivery' }),
    },
    {
      projectId: ids.research, projectName: 'Research',
      space: space(ids.researchDocuments, 'Research', {
        projectId: ids.research, projectName: 'Research',
      }),
    },
  ],
  agentHomes: [space(ids.ctoDocuments, 'CTO documents', { ownerAgentId: ids.cto })],
  agentHomesTruncated: false,
  shared: [space(ids.handbook, 'Handbook')],
  sharedTruncated: false,
  sharedWithMeCount: 2,
}

const page = (id, spaceId, title, kind, extra = {}) => ({
  organizationId: ids.org, projectId: ids.delivery, visibility: 'project', sensitivityTier: 'normal',
  taskId: null, createdBy: ids.user, deletedAt: null,
  id, spaceId, title, summary: null, kind, metadata: null, parentPageId: null, position: 0,
  status: 'published', labels: [], latestVersion: null, publishedVersion: null,
  publishedVersionId: null, childPageIds: [], sourceRef: `kb://first-party/pages/${id}`,
  visibilityReason: 'owner', policyChainTrace: [], createdAt: at, updatedAt: at, revision: 1,
  mime: null, sizeBytes: '2048', shareCount: 0, ...extra,
})

const pages = {
  [ids.myDocuments]: [
    page(ids.contracts, ids.myDocuments, 'Contracts', 'folder', {
      childPageIds: [ids.contracts2026],
    }),
    page(ids.contracts2026, ids.myDocuments, '2026', 'folder', {
      childPageIds: [ids.supplier, ids.rates], parentPageId: ids.contracts,
    }),
    page(ids.supplier, ids.myDocuments, 'Supplier agreement', 'document', {
      parentPageId: ids.contracts2026,
    }),
    page(ids.rates, ids.myDocuments, 'Rates', 'spreadsheet', {
      parentPageId: ids.contracts2026, position: 1,
    }),
    page(ids.notes, ids.myDocuments, 'Notes', 'document', { position: 1, status: 'draft' }),
    page(ids.diagram, ids.myDocuments, 'diagram.png', 'file', {
      mime: 'image/png', position: 2,
    }),
  ],
  [ids.deliveryDocuments]: [
    page(ids.specs, ids.deliveryDocuments, 'Specs', 'folder', { childPageIds: [ids.apiSpec] }),
    page(ids.apiSpec, ids.deliveryDocuments, 'API spec', 'document', {
      parentPageId: ids.specs, status: 'draft',
    }),
    page(ids.runbook, ids.deliveryDocuments, 'Runbook', 'document', { position: 1 }),
  ],
  [ids.handbook]: [page(ids.onboarding, ids.handbook, 'Onboarding', 'document')],
}

const spaceRecord = (rootSpace) => ({
  id: rootSpace.spaceId, ownerAgentId: rootSpace.ownerAgentId, name: rootSpace.name,
  description: null, metadata: null, writeRestricted: false, memberUserIds: [], memberAgentIds: [],
  canWrite: true, canManageAccess: true, organizationId: ids.org, projectId: rootSpace.projectId,
  teamId: ids.team, channelId: null, threadId: null, userId: null,
  visibility: rootSpace.visibility, sensitivityTier: 'normal', privateToAgentId: null,
  createdBy: ids.user, deletedAt: null, sourceRef: `kb://first-party/spaces/${rootSpace.spaceId}`,
  visibilityReason: 'team', policyChainTrace: [], createdAt: at, updatedAt: at,
})

const rootSpaces = [
  knowledgeRoot.myDocuments,
  ...knowledgeRoot.projects.map((entry) => entry.space),
  ...knowledgeRoot.agentHomes,
  ...knowledgeRoot.shared,
]

const commsAccount = (id, label, provider, teamId, address) => ({
  id, label, address, provider, teamId, status: 'active', canRead: true, canReply: true,
  canSync: true, canManage: true, historyComplete: true, historyTruncated: false, activatedAt: at,
  mailboxConnectionId: id, health: 'healthy', syncHealthCode: 'healthy',
  lastSyncAttemptAt: at, lastSyncedAt: at,
})

const commsTeam = (id, name) => ({
  id, name, externalOrgId: 'portal-123', externalTeamId: 'portal-123', canConfigure: true,
})

export const reorderMailboxes = ['Archive', 'Personal', 'Receipts'].map(name => ({
  id: name.toLowerCase(), address: name.toLowerCase() + '@example.test', label: name + ' mailbox',
  source: 'gmail', scope: 'personal', status: 'active', canRead: true, canCompose: true, canSend: true,
}))

/** Replies waiting in threads, which the menu's Threads row says. */
export const UNREAD_THREADS = 5

const paged = (data) => ({ data, meta: { hasMore: false, nextCursor: null, prevCursor: null } })

/**
 * `navigationStyle`: where the reader wants an agent's conversations — `tree`
 * lists them under its row in the menu, `classic` in the DM's own column, and
 * `null` is a reader who has never chosen. The reader's preferences answer
 * `/api/auth/me` and change when `PATCH /api/auth/me/preferences` says so, as
 * the account's would. `groupDmWithAgent` adds a group DM of people and the
 * Designer alone, holding three conversations: the one DM the menu has no
 * agent row for, so no tree. `session` has the last word on what
 * `/api/auth/me` answers, for a suite that needs another kind of sign-in over
 * the same organisation.
 */
export const createSidebarMenuFixtures = ({
  groupDmWithAgent = false,
  localAgentIds = [],
  mailboxes = [],
  navigationStyle = 'tree',
  nonMemberChannelId,
  session = (account) => account,
  unreadByChannel = {},
  unreadMessages = [],
  unreadConversations = [],
} = {}) => {
  const mutedRooms = new Map()
  const calls = []
  const conversationQueries = []
  const patches = []
  let failNextPatch = false
  let patchDelayMs = 0
  let delayedAnswerLanded = null
  const unanswered = new Set()
  const preferences = {
    ...me.user.preferences,
    ...(navigationStyle ? { navigationStyle } : {}),
  }
  const currentMe = () => session({ ...me, user: { ...me.user, preferences: { ...preferences } } })
  const groupTitles = ['Pricing question', 'Launch notes', 'Copy review']
  const channelList = groupDmWithAgent
    ? [...channels, dm(ids.agentGroupDm, 36, 'Jakub Rafaj and Designer', { isGroupDm: true })]
    : channels
  const agentList = agents.map(held => ({
    ...held,
    ...(localAgentIds.includes(held.id) ? { provider: 'local/ollama' } : {}),
    ...(groupDmWithAgent && held.id === ids.designer ? { channelIds: [...held.channelIds, ids.agentGroupDm] } : {}),
  }))
  const conversationList = groupDmWithAgent
    ? {
      ...conversations,
      [ids.designer]: groupTitles.map((title, index) =>
        conversation(ids.designer, ids.agentGroupDm, 'Jakub Rafaj and Designer', index, { title })),
    }
    : conversations

  const answer = (path, url) => {
    if (path === '/api/auth/me' || path === '/api/auth/me/preferences') return currentMe()
    if (path === '/api/auth/providers' || path === '/api/v1/identity/presence') return []
    if (path === '/api/auth/accounts') return { accounts: [] }
    if (path === '/api/v1/identity/organizations/current') return null
    // The startup appearance gate refuses anything but a whole answer, and
    // without one no screen mounts.
    if (path === '/api/v1/identity/themes') {
      return { themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'nessie',
        canManageOrganization: false, canManageTeam: false }
    }
    if (path === '/api/v1/tasks/projects') return projects
    if (path === '/api/v1/identity/teams') return teams
    if (path === '/api/v1/messaging/channels') return channelList.map((channel) => ({
      ...channel,
      muted: mutedRooms.get(channel.id) ?? channel.muted,
      unreadCount: unreadByChannel[channel.id] ?? channel.unreadCount,
      viewerIsMember: channel.id === nonMemberChannelId ? false : channel.viewerIsMember,
    }))
    if (path === '/api/v1/identity/users') return users
    if (path === '/api/v1/agents' || path === '/api/v1/agents/all') return agentList
    if (path === '/api/v1/messaging/favorites') {
      return [{ targetId: ids.jakub, targetType: 'user', createdAt: at }]
    }
    if (path === '/api/v1/messaging/personal-assistant') {
      return {
        agent: personalAssistant,
        channel: channels.find((item) => item.id === ids.paDm),
        thread: null,
      }
    }
    if (path === '/api/v1/messaging/alerts/summary') {
      return {
        assignedWork: { projects: { [ids.delivery]: 4 }, total: 4 },
        knowledge: { projects: { [ids.delivery]: 1 }, total: 1 },
        unreadCount: 0,
      }
    }
    if (path === '/api/v1/messaging/threads/activity') return { hasMore: false, items: [], unreadTotal: UNREAD_THREADS }
    if (path === '/api/v1/messaging/channels/inbox/unread') {
      return inboxUnread({ channels: channelList, projects, threadsUnreadTotal: UNREAD_THREADS, unreadMessages })
    }
    if (path === '/api/v1/messaging/channels/unread') {
      const channelId = url.searchParams.get('channelId')
      return { items: channelId ? unreadConversations.filter((item) => item.channelId === channelId) : unreadMessages }
    }
    if (path === '/api/v1/messaging/direct-messages/unread') return {
      items: unreadMessages.filter((item) => channelList.some((channel) =>
        channel.id === item.channelId && channel.type === 'dm')),
    }
    if (path === '/api/v1/billing-platform/news') return { articles: [], notificationsMuted: false, unreadCount: 0 }
    if (path === '/api/v1/messaging/voice/capability') return { available: false }
    if (path === '/api/v1/billing-platform/announcements/banner') return null
    if (path === '/api/v1/billing-platform/billing/access') return {
      schema_version: 1, generated_at: new Date().toISOString(),
      subject: { product: 'nessie', organisation_id: ids.org, team_id: ids.team, user_id: ids.user },
      can_manage_billing: false, access: { allowed: true, status: 'paid', deadline: null }, consumables: { available: true },
    }
    if (path === '/api/v1/billing-platform/billing/capability') {
      return {
        canManageBilling: false, canReadTeamUsage: false, canReadStatement: false,
        scope: { organisationId: ids.org, teamId: ids.team, tokenVersion: 0, userId: ids.user },
      }
    }
    if (path === '/api/v1/workflows/workflow-runs') {
      return url.searchParams.get('status') === 'failed'
        ? [{ id: uuid(910), status: 'failed' }, { id: uuid(911), status: 'failed' }]
        : []
    }
    if (path === '/api/v1/workflows/approvals/pending/count') return { count: 0 }
    if (path.endsWith('/conversation-suggestions')) return { questions: [], generatedAt: null }
    if (path.endsWith('/ticket-work')) return { cards: [], pickups: [], viewerCanCreateTriggers: false }
    if (path.endsWith('/tasks') && path.includes('/boards/')) return { tasks: [], truncated: false, epics: [] }
    if (path.endsWith('/heartbeat') || path.endsWith('/read') || path.endsWith('/clear')) return {}

    // The conversation a thread route is standing in: the same record its row
    // in the menu was drawn from.
    const standing = /^\/api\/v1\/agents\/threads\/([^/]+)\/conversation$/u.exec(path)
    if (standing) {
      return Object.values(conversations).flat().find((row) => row.id === standing[1]) ?? null
    }

    const projectBoards = /^\/api\/v1\/tasks\/projects\/([^/]+)\/boards$/u.exec(path)
    if (projectBoards) return boards[projectBoards[1]] ?? []
    const oneProject = /^\/api\/v1\/tasks\/projects\/([^/]+)$/u.exec(path)
    if (oneProject) return projects.find((item) => item.id === oneProject[1]) ?? null

    if (path === '/api/v1/knowledge/root') return knowledgeRoot
    if (path === '/api/v1/knowledge/my-docs') return spaceRecord(knowledgeRoot.myDocuments)
    const spacePages = /^\/api\/v1\/knowledge\/spaces\/([^/]+)\/(?:pages|page-summaries)$/u.exec(path)
    if (spacePages) return pages[spacePages[1]] ?? []
    const oneSpace = /^\/api\/v1\/knowledge\/spaces\/([^/]+)$/u.exec(path)
    if (oneSpace) {
      const found = rootSpaces.find((item) => item.spaceId === oneSpace[1])
      return found ? spaceRecord(found) : null
    }
    const directoryPage = /^\/api\/v1\/knowledge\/directory\/pages\/([^/]+)$/u.exec(path)
    if (directoryPage) {
      const row = Object.values(pages).flat().find(item => item.id === directoryPage[1])
      if (!row) return null
      const space = rootSpaces.find(item => item.spaceId === row.spaceId)
      const project = knowledgeRoot.projects.find(entry => entry.space.spaceId === row.spaceId)
      const home = {
        spaceId: row.spaceId, spaceName: space.name, projectId: project?.projectId ?? null,
        projectName: project?.projectName ?? null, ownerAgentId: space.ownerAgentId ?? null, parentPath: [],
        rootKind: row.spaceId === ids.myDocuments ? 'personal' : project ? 'project' : space.ownerAgentId ? 'agent' : 'shared',
      }
      let parent = pages[row.spaceId].find(item => item.id === row.parentPageId)
      while (parent) {
        home.parentPath.unshift({ id: parent.id, title: parent.title })
        parent = pages[row.spaceId].find(item => item.id === parent.parentPageId)
      }
      return { page: row, listInSpace: true, shared: null, home }
    }
    const onePage = /^\/api\/v1\/knowledge\/pages\/([^/]+)$/u.exec(path)
    if (onePage) {
      return Object.values(pages).flat().find((item) => item.id === onePage[1]) ?? null
    }

    if (path === '/api/v1/comms/conversations/counts') {
      return url.searchParams.get('teamId') === ids.billingTeam
        ? { all: 2, mine: 0, assigned: 1, unassigned: 1 }
        : { all: 7, mine: 3, assigned: 4, unassigned: 3 }
    }
    if (path === '/api/v1/comms/mail/accounts') return mailboxes
    if (path === '/api/v1/comms/mail/accounts/summary') return { totalUnread: 0, accounts: [] }
    if (path === '/api/site-agent/pilot') return { enabled: false, canTeach: false }
    if (path === '/api/v1/executors/executor-sessions/catalog') return { sections: [] }
    if (path === '/api/v1/comms/overview/lifecycle' || path === '/api/v1/comms/overview/stages') {
      return { state: 'not_configured' }
    }
    if (path === '/api/v1/comms/endpoints') {
      return {
        endpoints: [
          commsAccount(ids.supportAccount, 'Support', 'email', ids.team, 'support@example.test'),
          commsAccount(
            ids.whatsappAccount, 'Sales line', 'whatsapp', ids.billingTeam, '+44 20 7946 0000',
          ),
        ],
        availableMailboxes: [],
      }
    }
    if (path === '/api/v1/comms/crm-authorities') {
      return {
        catalogEntryId: 'deepcrm', canLink: true,
        teams: [commsTeam(ids.team, 'Product'), commsTeam(ids.billingTeam, 'Billing')],
        authorities: [],
      }
    }
    if (path === '/api/v1/comms/connections') return { connections: [] }
    return undefined
  }

  const respond = async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    calls.push(`${request.method()} ${path}`)
    if (request.method() === 'PATCH' && path.endsWith('/notifications')) {
      const room = channelList.find(channel => path === '/api/v1/messaging/channels/' + channel.id + '/notifications')
      if (room) {
        const muted = request.postDataJSON()?.muted
        if (typeof muted !== 'boolean' || room.id === nonMemberChannelId || room.viewerIsMember === false) {
          return route.fulfill({ status: 403, json: { error: 'Membership required.' } })
        }
        mutedRooms.set(room.id, muted)
        return route.fulfill({ json: { data: { muted } } })
      }
    }
    if (path === '/api/auth/me/preferences' && request.method() === 'PATCH') {
      const body = request.postDataJSON() ?? {}
      patches.push(body)
      if (failNextPatch) {
        failNextPatch = false
        return route.fulfill({
          json: { error: { code: 'INTERNAL_ERROR', message: 'The account could not be saved' } },
          status: 500,
        })
      }
      Object.assign(preferences, body)
      // The answer is the account as this write left it, however late it lands.
      const answered = currentMe()
      const landed = delayedAnswerLanded
      if (patchDelayMs > 0) {
        const wait = patchDelayMs
        patchDelayMs = 0
        delayedAnswerLanded = null
        await new Promise((done) => { setTimeout(done, wait) })
      }
      await route.fulfill({ json: { data: answered } })
      landed?.()
      return undefined
    }
    if (path.endsWith('/stream')) {
      return route.fulfill({ body: '', contentType: 'text/event-stream' })
    }
    if (path.endsWith('/avatar')) return route.fulfill({ status: 204 })

    const listed = /^\/api\/v1\/agents\/([^/]+)\/(?:conversations|conversation-summaries)$/u.exec(path)
    if (listed) {
      conversationQueries.push(url.search)
      const limit = Number(url.searchParams.get('limit') ?? 25)
      // The cursor is where the next page starts, so Load more reaches every row.
      const offset = Number(url.searchParams.get('cursor') ?? 0)
      const rows = (conversationList[listed[1]] ?? [])
        .filter((row) => row.channel.id === url.searchParams.get('channelId'))
        // `bound=only` reads Ongoing, `bound=exclude` the chats.
        .filter((row) => url.searchParams.get('bound') === 'only' ? Boolean(row.source)
          : url.searchParams.get('bound') === 'exclude' ? !row.source : true)
      const more = rows.length > offset + limit
      return route.fulfill({ json: {
        data: rows.slice(offset, offset + limit),
        meta: { hasMore: more, nextCursor: more ? String(offset + limit) : null, prevCursor: null },
      } })
    }
    if (path.endsWith('/messages')) {
      const unread = unreadConversations.find((item) =>
        path === `/api/v1/messaging/threads/${item.href.split('/').at(-1)}/messages`)
      return route.fulfill({ json: paged(unread ? [{
        id: unread.href.split('/').at(-1), threadId: unread.href.split('/').at(-1),
        role: 'assistant', agentId: ids.designer, attachmentCount: 0, ...unread.latestMessage,
      }] : []) })
    }
    const projectDocs = /^\/api\/v1\/knowledge\/projects\/([^/]+)\/documents$/u.exec(path)
    if (projectDocs && request.method() === 'POST') {
      const entry = knowledgeRoot.projects.find(project => project.projectId === projectDocs[1])
      return route.fulfill({ json: { data: entry ? spaceRecord(entry.space) : null } })
    }
    // A project's Docs tab reads the project's own spaces, a page at a time.
    const projectId = url.searchParams.get('projectId')
    if (path === '/api/v1/knowledge/spaces' && projectId) {
      return route.fulfill({ json: paged(knowledgeRoot.projects
        .filter((entry) => entry.projectId === projectId)
        .map((entry) => spaceRecord(entry.space))) })
    }

    const data = answer(path, url)
    if (data !== undefined) return route.fulfill({ json: { data } })
    const shared = request.method() === 'GET' ? shellRead(path) : undefined
    if (shared !== undefined) return route.fulfill({ json: { data: shared } })
    // A read this fixture does not know still answers, as an empty list, so a
    // page beside the menu settles instead of retrying. It is named in the
    // run's report: a menu that depends on one is a menu this fixture has not
    // fed.
    unanswered.add(`${request.method()} ${path}`)
    return route.fulfill({ json: { data: [] } })
  }

  return {
    calls,
    conversationQueries,
    /**
     * The next preferences write answers after this long: the first of two in
     * flight. Resolves once that late answer has been sent.
     */
    delayNextPatch: (ms) => {
      patchDelayMs = ms
      return new Promise((done) => { delayedAnswerLanded = done })
    },
    /** The next preferences write is refused. */
    failNextPatch: () => { failNextPatch = true },
    patches,
    preferences: () => ({ ...preferences }),
    me: currentMe,
    respond,
    unanswered: () => [...unanswered].sort(),
  }
}
