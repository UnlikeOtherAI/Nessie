/**
 * Demo data for the Projects user-documentation screenshots
 * (skills/product-docs/SKILL.md → "Screenshots"). An invented bakery, its
 * invented people and agents: nothing here belongs to a real customer.
 */

export const ORG = 'd0000000-0000-4000-8000-000000000001'
export const ME = 'd1000000-0000-4000-8000-000000000001'
export const TOM = 'd1000000-0000-4000-8000-000000000002'
export const PRIYA = 'd1000000-0000-4000-8000-000000000003'
export const SAM = 'd1000000-0000-4000-8000-000000000004'
export const COPYWRITER = 'd2000000-0000-4000-8000-000000000001'
export const SCOUT = 'd2000000-0000-4000-8000-000000000002'
export const PM = 'd2000000-0000-4000-8000-000000000003'
export const PROJECT = 'd3000000-0000-4000-8000-000000000001'
export const WEBSITE = 'd3000000-0000-4000-8000-000000000002'
export const FITOUT = 'd3000000-0000-4000-8000-000000000003'
export const HAMPERS = 'd3000000-0000-4000-8000-000000000004'
export const BOARD = 'd4000000-0000-4000-8000-000000000001'
export const MARKETING = 'd4000000-0000-4000-8000-000000000002'
export const COL = {
  todo: 'd5000000-0000-4000-8000-000000000001',
  doing: 'd5000000-0000-4000-8000-000000000002',
  review: 'd5000000-0000-4000-8000-000000000003',
  done: 'd5000000-0000-4000-8000-000000000004',
} as const
export const CHANNEL = 'd6000000-0000-4000-8000-000000000001'
export const T0 = '2026-11-02T09:00:00.000Z'
const recent = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

export const projects = [
  { id: PROJECT, name: 'Spring menu launch', avatarEmoji: '🌸', avatarAttachmentId: null, archivedAt: null as string | null,
    description: 'Twelve new dishes in both shops by 1 March.', visibility: 'public', memberCount: 3, organizationId: ORG,
    createdAt: T0, updatedAt: T0 },
  { id: WEBSITE, name: 'Website refresh', avatarEmoji: '🌐', avatarAttachmentId: null, archivedAt: null as string | null,
    description: 'New photos, menus and online orders.', visibility: 'public', memberCount: 3, organizationId: ORG,
    createdAt: T0, updatedAt: T0 },
  { id: FITOUT, name: 'Old Town shop fit-out', avatarEmoji: '🔨', avatarAttachmentId: null, archivedAt: null as string | null,
    description: 'Counter, ovens and seating for the second shop.', visibility: 'protected', memberCount: 2,
    organizationId: ORG, createdAt: T0, updatedAt: T0 },
  { id: HAMPERS, name: 'Christmas hampers 2025', avatarEmoji: '🎁', avatarAttachmentId: null,
    archivedAt: '2026-01-10T10:00:00Z' as string | null, description: 'Hamper orders and delivery.', visibility: 'public',
    memberCount: 3, organizationId: ORG, createdAt: T0, updatedAt: T0 },
].map((row) => ({ ...row, viewerCanManageArchive: true, viewerCanWrite: !row.archivedAt }))

export const users = [
  { id: ME, displayName: 'Maya Okafor', email: 'maya@tideline.example' },
  { id: TOM, displayName: 'Tom Lindqvist', email: 'tom@tideline.example' },
  { id: PRIYA, displayName: 'Priya Raman', email: 'priya@tideline.example' },
  { id: SAM, displayName: 'Sam Achterberg', email: 'sam@tideline.example' },
]
export const members = users.slice(0, 3).map((user, index) => ({
  userId: user.id, displayName: user.displayName, email: user.email, role: index === 0 ? 'owner' : 'member',
  avatarUrl: null, joinedAt: T0, user: { id: user.id, displayName: user.displayName, email: user.email },
}))
const agent = (id: string, name: string, role: string, systemManaged = false) => ({
  id, name, role, status: 'idle', systemManaged, visibility: 'team', channelIds: [CHANNEL], lastActivityAt: recent(1),
  avatarEmoji: null, avatarAttachmentId: null,
})
export const agents = [
  agent(COPYWRITER, 'Copywriter', 'Menu and website copy'),
  agent(SCOUT, 'Supplier scout', 'Finds and compares suppliers'),
  agent(PM, 'Project Manager', 'Sets up ticket workflows', true),
]

export const board = (id = BOARD, name = 'Launch board', isDefault = true, emoji: string | null = null) => ({
  id, projectId: PROJECT, name, systemNameKey: null, iconEmoji: emoji, isDefault, position: isDefault ? 0 : 1,
  style: 'kanban', filter: { sources: 'all' }, archivedAt: null,
  columns: [
    { id: COL.todo, boardId: id, name: 'To do', iconEmoji: null, systemNameKey: null, category: 'todo', position: 0, stateBindings: [] },
    { id: COL.doing, boardId: id, name: 'In progress', iconEmoji: '🔥', systemNameKey: null, category: 'in_progress', position: 1, stateBindings: [] },
    { id: COL.review, boardId: id, name: 'Review', iconEmoji: '👀', systemNameKey: null, category: 'review', position: 2, stateBindings: [] },
    { id: COL.done, boardId: id, name: 'Done', iconEmoji: '✅', systemNameKey: null, category: 'done', position: 3, stateBindings: [] },
  ],
})
export const boards = [board(), board(MARKETING, 'Marketing', false, '📣')]

const type = (n: number, name: string, icon: string, color: string, role = 'standard', taskCount = 0) => ({
  boardId: BOARD, color, icon, id: `d7000000-0000-4000-8000-00000000000${n}`, name, position: n - 1, role,
  systemNameKey: null, taskCount,
})
export const types = [
  type(1, 'Task', 'task', '#3b82f6', 'standard', 6),
  type(2, 'Design', 'design', '#ec4899', 'standard', 2),
  type(3, 'Bug', 'bug', '#ef4444', 'standard', 1),
  type(4, 'Epic', 'epic', '#8b5cf6', 'epic', 2),
]
const typeSummary = (name: string) => {
  const found = types.find((item) => item.name === name)!
  return { color: found.color, icon: found.icon, id: found.id, name, role: found.role, systemNameKey: null }
}

const label = (n: number, name: string, color: string) => ({
  boardId: BOARD, color, createdAt: T0, external: false, id: `d8000000-0000-4000-8000-00000000000${n}`, name,
  projectId: PROJECT, source: null, taskCount: 2, updatedAt: T0,
})
export const labels = [
  label(1, 'Kitchen', '#f97316'),
  label(2, 'Front of house', '#22c55e'),
  label(3, 'Marketing', '#8b5cf6'),
  label(4, 'Supplier', '#0ea5e9'),
]
const labelSummary = (name: string) => {
  const found = labels.find((item) => item.name === name)!
  return { color: found.color, external: false, id: found.id, name }
}

export const FIELD_COST = 'd9000000-0000-4000-8000-000000000001'
export const FIELD_SHOP = 'd9000000-0000-4000-8000-000000000002'
export const fields = [
  { id: FIELD_COST, projectId: PROJECT, name: 'Budget (€)', type: 'number', showOnCard: true, position: 0, options: [], config: { decimals: 0 },
    createdAt: T0, updatedAt: T0 },
  { id: FIELD_SHOP, projectId: PROJECT, name: 'Shop', type: 'select', showOnCard: true, config: {}, position: 1,
    options: [
      { id: 'shop-1', label: 'Harbour Street', tone: 'info', retiredAt: null },
      { id: 'shop-2', label: 'Old Town', tone: 'warning', retiredAt: null },
      { id: 'shop-3', label: 'Both shops', tone: 'muted', retiredAt: null },
    ],
    createdAt: T0, updatedAt: T0 },
  { id: 'd9000000-0000-4000-8000-000000000003', projectId: PROJECT, name: 'Recipe sheet', type: 'url', showOnCard: false,
    position: 2, options: [], config: {}, createdAt: T0, updatedAt: T0 },
]

const STATUS_COLUMN = { done: COL.done, inbox: COL.todo, in_progress: COL.doing, review: COL.review } as const
type Status = keyof typeof STATUS_COLUMN
export const taskId = (n: number) => `db000000-0000-4000-8000-${String(n).padStart(12, '0')}`
type Who = { agent?: string; user?: string }
const nameOf = (who: Who) => who.agent
  ? agents.find((item) => item.id === who.agent)?.name ?? null
  : users.find((item) => item.id === who.user)?.displayName ?? null

const ticket = (
  n: number, title: string, typeName: string | null, status: Status, who: Who, extra: Record<string, unknown> = {},
) => ({
  id: taskId(n), organizationId: ORG, projectId: PROJECT, boardId: BOARD, iterationId: null, storyPoints: null,
  fieldValues: {}, externalLink: null, agentId: null, parentTaskId: null, parentPosition: null,
  type: typeName ? typeSummary(typeName) : null, runId: null, status, priority: 'medium', dueDate: null, archivedAt: null,
  title, purpose: null, detail: null, assigneeUserId: who.user ?? null, assigneeAgentId: who.agent ?? null,
  assigneeName: nameOf(who), ownerUserId: ME, ownerName: 'Maya Okafor', createdByUserId: ME, labels: [],
  commentCount: 0, attachmentCount: 0, viewerCanEdit: true, createdAt: T0, updatedAt: recent(n),
  columnId: STATUS_COLUMN[status], position: n, ...extra,
})
const inEpic = (epic: number, position: number) => ({ parentTaskId: taskId(epic), parentPosition: position })

export const WRITE_MENU = taskId(1)
export const tasks = [
  ticket(1, 'Write the menu descriptions', 'Task', 'in_progress', { agent: COPYWRITER }, {
    priority: 'high', dueDate: '2026-11-20T00:00:00.000Z', labels: [labelSummary('Marketing')], commentCount: 3,
    attachmentCount: 1, purpose: 'Short, warm descriptions for the twelve new dishes, with allergens.',
    fieldValues: { [FIELD_SHOP]: 'shop-3' },
    detail: [
      'Write a description of **30–40 words** for each new dish on the spring menu.',
      '',
      '- Lead with the taste, then the ingredients',
      '- Name every allergen at the end',
      '- Use the recipe sheets in the project Docs',
    ].join('\n'),
  }),
  ticket(2, 'Menu photography', 'Epic', 'in_progress', { user: ME }, { priority: 'high' }),
  ticket(3, 'Book the photographer', 'Task', 'done', { user: ME }, inEpic(2, 0)),
  ticket(4, 'Shot list for the twelve dishes', 'Task', 'review', { agent: COPYWRITER }, {
    ...inEpic(2, 1), commentCount: 2, labels: [labelSummary('Marketing')] }),
  ticket(5, 'Retouch and upload the photos', 'Design', 'inbox', { user: PRIYA }, {
    ...inEpic(2, 2), dueDate: '2026-12-04T00:00:00.000Z' }),
  ticket(6, 'Allergen labels', 'Epic', 'inbox', { user: TOM }),
  ticket(7, 'Check allergens with the kitchen', 'Task', 'review', { user: TOM }, {
    ...inEpic(6, 0), priority: 'urgent', labels: [labelSummary('Kitchen')] }),
  ticket(8, 'Print the shelf labels', 'Task', 'inbox', { user: PRIYA }, {
    ...inEpic(6, 1), labels: [labelSummary('Front of house')], fieldValues: { [FIELD_COST]: 180 } }),
  ticket(9, 'Compare three flour suppliers', 'Task', 'in_progress', { agent: SCOUT }, {
    labels: [labelSummary('Supplier')], fieldValues: { [FIELD_COST]: 2400 }, commentCount: 1 }),
  ticket(10, 'Design the spring window display', 'Design', 'inbox', {}, {
    fieldValues: { [FIELD_SHOP]: 'shop-1' }, priority: 'low' }),
  ticket(11, 'Price list shows last year’s prices', 'Bug', 'inbox', { user: TOM }, { priority: 'high' }),
  ticket(12, 'Train the counter team on the new dishes', 'Task', 'inbox', { user: TOM }, {
    labels: [labelSummary('Front of house')], dueDate: '2026-12-15T00:00:00.000Z' }),
  ticket(13, 'Agree the tasting day date', 'Task', 'done', { user: ME }),
]
export const epics = [
  { archivedAt: null, columnId: COL.doing, id: taskId(2), progress: { done: 1, total: 3 }, status: 'in_progress',
    title: 'Menu photography', type: typeSummary('Epic') },
  { archivedAt: null, columnId: COL.todo, id: taskId(6), progress: { done: 0, total: 2 }, status: 'inbox',
    title: 'Allergen labels', type: typeSummary('Epic') },
]

export const comments = [
  { id: 'dc000000-0000-4000-8000-000000000001', taskId: WRITE_MENU, author: { kind: 'user', userId: ME },
    body: 'The recipe sheets are in Docs › Spring menu. Keep it under 40 words a dish, please.',
    createdAt: recent(26), updatedAt: recent(26), editedAt: null, external: null, attachments: [],
    viewerCanDelete: true, viewerCanEdit: true },
  { id: 'dc000000-0000-4000-8000-000000000002', taskId: WRITE_MENU, author: { kind: 'agent', agentId: COPYWRITER },
    body: 'Drafts for the first six dishes are in **Menu descriptions – draft**. Two need a decision: is the rhubarb tart vegan, and does the seeded rye contain sesame?',
    createdAt: recent(5), updatedAt: recent(5), editedAt: null, external: null, attachments: [],
    viewerCanDelete: false, viewerCanEdit: false },
  { id: 'dc000000-0000-4000-8000-000000000003', taskId: WRITE_MENU, author: { kind: 'user', userId: TOM },
    body: 'The tart is vegan. The rye has sesame — please list it.',
    createdAt: recent(2), updatedAt: recent(2), editedAt: null, external: null, attachments: [],
    viewerCanDelete: false, viewerCanEdit: false },
]

export const attachments = [{
  commentId: null, createdAt: recent(30), downloadPath: '/api/attachments/dd000000-0000-4000-8000-000000000001',
  external: null, filename: 'spring-menu-dishes.pdf', hasThumbnail: false, height: null,
  id: 'dd000000-0000-4000-8000-000000000001', inline: false, kind: 'file', mime: 'application/pdf', removed: null,
  sizeBytes: '412000', taskId: WRITE_MENU, thumbnailPath: null, uploaderUserId: ME, width: null,
}]

const step = (n: number, title: string, done: boolean, result: string | null = null) => ({
  id: `de000000-0000-4000-8000-00000000000${n}`, key: `step-${n}`, title, instructions: '',
  completedAt: done ? recent(10 - n) : null, result,
})
export const checklist = {
  id: 'de000000-0000-4000-8000-000000000000', taskId: WRITE_MENU, title: 'Menu copy',
  steps: [
    step(1, 'Read the recipe sheets', true, 'All twelve sheets read; two had no allergen list.'),
    step(2, 'Draft six savoury dishes', true, 'Drafted in Menu descriptions – draft.'),
    step(3, 'Draft six sweet dishes', false),
    step(4, 'Ask the kitchen about open allergen questions', false),
  ],
}

export const channels = [
  { id: CHANNEL, label: 'spring-menu', name: 'spring-menu', type: 'standard', visibility: 'public', projectId: PROJECT,
    teamName: null, unreadCount: 2, systemChannelType: null, archivedAt: null, lastMessageAt: recent(1) },
  { id: 'd6000000-0000-4000-8000-000000000002', label: 'kitchen', name: 'kitchen', type: 'standard', visibility: 'public',
    projectId: PROJECT, teamName: null, unreadCount: 0, systemChannelType: null, archivedAt: null,
    lastMessageAt: recent(4) },
]

export const SPACE = 'df000000-0000-4000-8000-000000000001'
const page = (n: number, title: string, kind: string, hours: number) => ({
  id: `df100000-0000-4000-8000-00000000000${n}`, spaceId: SPACE, spaceName: 'Spring menu', title, kind,
  status: 'published', updatedAt: recent(hours),
})
export const recentPages = [
  page(1, 'Menu descriptions – draft', 'document', 5),
  page(2, 'Recipe sheets', 'folder', 30),
  page(3, 'Supplier price comparison', 'spreadsheet', 48),
  page(4, 'Tasting day plan', 'document', 72),
]
