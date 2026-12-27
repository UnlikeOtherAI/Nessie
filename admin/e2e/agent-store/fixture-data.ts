import type {
  AgentInstallPlan,
  AgentListingCounts,
  AgentListingDetail,
  AgentListingItemSummary,
  AgentListingManage,
  AgentListingSummary,
  AgentStoreAudience,
  AgentStoreCategory,
  AgentStoreMineRow,
  AgentStorePublishableAgent,
  ModelTierCallerOffer,
  ModelTierOffer,
  ModelTierOffers,
} from '@nessie/schemas'

import type { AgentModelOption } from '../../src/lib/api-client'

/**
 * A small store for the fixture: listings in each audience and several
 * categories, one of them longer than a collapsed shelf, and two complete
 * listings — a public support agent and a team writer with instructions only.
 */

export const TEAM_NAME = 'Customer Support'
export const ORGANIZATION_NAME = 'Northwind'

const id = (index: number): string => `b0000000-0000-4000-8000-${String(index).padStart(12, '0')}`
export const itemId = (index: number): string => `c0000000-0000-4000-8000-${String(index).padStart(12, '0')}`
export const AGENT_REFUND_DESK = 'd0000000-0000-4000-8000-000000000001'
export const AGENT_NEW = 'd0000000-0000-4000-8000-000000000099'

const NO_COUNTS: AgentListingCounts = {
  checklists: 0, documents: 0, examples: 0, lessons: 0, procedures: 0, schedules: 0,
}

const listing = (
  index: number,
  name: string,
  category: AgentStoreCategory,
  audience: AgentStoreAudience,
  overrides: Partial<AgentListingSummary> = {},
): AgentListingSummary => ({
  audience,
  avatarBackgroundColor: ['#2f6f5e', '#7a4b8f', '#b5462f', '#2c5b8a'][index % 4] ?? null,
  avatarUrl: null,
  category,
  counts: { ...NO_COUNTS, documents: index % 4, lessons: index % 5, procedures: 2 + (index % 9) },
  id: id(index),
  installCount: null,
  installedHere: false,
  name,
  publishedAt: '2026-10-04T09:00:00.000Z',
  publisherName: null,
  role: 'Specialist',
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  status: 'listed',
  summary: `${name} takes one kind of work off a team and already knows how that work is done well.`,
  version: 1,
  ...overrides,
})

export const REFUND_DESK: AgentListingSummary = listing(1, 'Refund Desk', 'support', 'global', {
  counts: { checklists: 1, documents: 3, examples: 1, lessons: 2, procedures: 3, schedules: 1 },
  installCount: 37,
  publisherName: 'Northwind',
  role: 'Support specialist',
  summary: 'Handles refund requests end to end and knows when to hand over to a person.',
  version: 3,
})

const engineering = Array.from({ length: 14 }, (_, offset) =>
  listing(100 + offset, `Build Helper ${offset + 1}`, 'engineering', offset % 3 === 0 ? 'global' : 'organization'))

const writer = listing(6, 'Release Notes Writer', 'writing', 'team', { counts: NO_COUNTS, role: 'Technical writer' })
export const WRITER_DETAIL: AgentListingDetail = {
  ...writer,
  checks: { checkedAt: '2026-10-03T14:20:00.000Z', kept: [], reviewedAt: null },
  description: 'Turns completed tickets into release notes for the team.',
  installs: [], manage: null, modelHint: null, needs: { apps: [], grants: [] },
  versions: [{ changeNote: null, current: true, number: 1, publishedAt: '2026-10-04T09:00:00.000Z' }],
  viewer: { canInstall: true, installRefusal: null },
  worksWithTeam: false,
}
export const WRITER_PLAN: AgentInstallPlan = {
  ...WRITER_DETAIL.needs, counts: writer.counts, modelHint: null, modelTier: null,
  name: writer.name, teamName: TEAM_NAME, tools: [],
}

export const LISTINGS: AgentListingSummary[] = [
  REFUND_DESK,
  listing(2, 'Ticket Triage', 'support', 'organization', { role: 'Support coordinator' }),
  listing(3, 'Returns Helper', 'support', 'team', { installedHere: true, role: 'Support specialist' }),
  listing(4, 'Lead Qualifier', 'sales', 'global', { installCount: 4, role: 'Sales development' }),
  listing(5, 'Proposal Writer', 'sales', 'organization', { role: 'Sales writer' }),
  ...engineering,
  writer,
]

export const CATEGORY_ORDER: AgentStoreCategory[] = [
  'sales', 'support', 'marketing', 'engineering', 'operations', 'finance', 'people', 'research', 'writing',
  'personal', 'other',
]

// ─── Refund Desk, in full ───────────────────────────────────────────────────

const item = (
  index: number,
  kind: AgentListingItemSummary['kind'],
  title: string,
  overrides: Partial<AgentListingItemSummary> = {},
): AgentListingItemSummary => ({
  chars: 400 + index * 37,
  documentRole: null,
  folder: null,
  id: itemId(index),
  kind,
  memoryKind: null,
  position: index,
  title,
  ...overrides,
})

export const REFUND_ITEMS: AgentListingItemSummary[] = [
  item(1, 'identity', 'AGENTS.md'),
  item(2, 'working_rules', 'personality.md'),
  item(3, 'document', 'Handle a refund', { documentRole: 'procedure', folder: 'Procedures' }),
  item(4, 'document', 'Refund confirmation', { documentRole: 'template', folder: 'Templates' }),
  item(5, 'document', 'What a refund is', { documentRole: 'knowledge' }),
  item(6, 'memory', 'Check the order is inside the return window before anything else', { memoryKind: 'procedure' }),
  item(7, 'memory', 'Ask for the order reference in the first reply', { memoryKind: 'procedure' }),
  item(8, 'memory', 'Hand over to a person when the amount is above the limit', { memoryKind: 'procedure' }),
  item(9, 'memory', 'A reply that worked for a late delivery', { memoryKind: 'example' }),
  item(10, 'memory', 'A refund promised before checking the payment failed twice', { memoryKind: 'experience' }),
  item(11, 'memory', 'Customers answer faster when the first message names the next step', { memoryKind: 'experience' }),
  item(12, 'checklist', 'Refund triage'),
  item(13, 'schedule', 'Morning refund sweep'),
]

export const WRITER_ITEMS = [item(21, 'identity', 'AGENTS.md'), item(22, 'working_rules', 'personality.md')]

export const ITEM_TEXT: Record<string, string> = {
  [itemId(21)]: '# Release Notes Writer\n\nDescribe each change from a completed ticket.',
  [itemId(22)]: 'Start with what changed for the reader. Use the labels they see in the app.',
  [itemId(1)]: [
    '# Refund Desk',
    '',
    'You handle refund requests for the team. You answer the customer, check the order, and either',
    'complete the refund or hand over to a person with everything they need.',
    '',
    '## What you never do',
    '',
    '- Promise a refund before the payment has been checked.',
    '- Decide a refund above the limit on your own.',
  ].join('\n'),
  [itemId(2)]: [
    '# How you talk',
    '',
    'Short, warm, and specific. Name the next step in every message.',
    '',
    '## Learned preferences',
    '',
    '- Lead with the answer, then the reason.',
  ].join('\n'),
  [itemId(3)]: '# Handle a refund\n\n1. Find the order.\n2. Check the return window.\n3. Check the payment.\n4. Refund, or hand over.',
  [itemId(6)]: 'Check the order is inside the return window before anything else.',
}

export const refundDetail = (overrides: Partial<AgentListingDetail> = {}): AgentListingDetail => ({
  ...REFUND_DESK,
  checks: {
    checkedAt: '2026-10-03T14:20:00.000Z',
    kept: [],
    reviewedAt: '2026-10-04T08:55:00.000Z',
  },
  description: [
    'Refund Desk answers refund requests in a support channel or a shared mailbox.',
    'It checks the order and the payment, completes the refund when the rules allow it, and hands over',
    'to a person with the whole story when they do not.',
  ].join(' '),
  installs: [],
  manage: null,
  modelHint: { displayName: 'GPT-5 mini', model: 'gpt-5-mini', provider: 'openai', tier: 'medium' },
  needs: {
    apps: [
      { appSlug: 'stripe', catalogueKey: 'stripe', name: 'Stripe', state: 'connected' },
      { appSlug: 'zendesk', catalogueKey: 'zendesk', name: 'Zendesk', state: 'connectable' },
      { appSlug: null, catalogueKey: 'northwind-erp', name: 'Northwind ERP', state: 'unavailable' },
    ],
    grants: ['mailbox', 'send_mail'],
  },
  versions: [
    { changeNote: 'Learned how to handle late deliveries.', current: true, number: 3, publishedAt: '2026-10-04T09:00:00.000Z' },
    { changeNote: 'Added the refund triage checklist.', current: false, number: 2, publishedAt: '2026-09-20T09:00:00.000Z' },
    { changeNote: null, current: false, number: 1, publishedAt: '2026-09-02T09:00:00.000Z' },
  ],
  viewer: { canInstall: true, installRefusal: null },
  worksWithTeam: false,
  ...overrides,
})

export const manageOf = (overrides: Partial<AgentListingManage> = {}): AgentListingManage => ({
  canPublishVersion: true,
  canRemove: false,
  canWithdraw: true,
  installCount: 37,
  lastDecision: null,
  openVersion: null,
  sourceAgentId: AGENT_REFUND_DESK,
  ...overrides,
})

export const REFUND_PLAN: AgentInstallPlan = {
  apps: refundDetail().needs.apps,
  counts: REFUND_DESK.counts,
  grants: ['mailbox', 'send_mail'],
  modelHint: { displayName: 'GPT-5 mini', model: 'gpt-5-mini', provider: 'openai', tier: 'medium' },
  modelTier: 'medium',
  name: 'Refund Desk',
  teamName: TEAM_NAME,
  tools: [
    { id: 'web_search', name: 'Web search' },
    { id: 'kb_search', name: 'Search documents' },
    { id: 'kb_page_read', name: 'Read documents' },
    { id: 'todo_write', name: 'To-dos' },
  ],
}

const option = (provider: string, providerDisplayName: string, model: string, displayName: string): AgentModelOption =>
  ({ displayName, model, provider, providerDisplayName, source: 'ledger' })

export const MODEL_OPTIONS: AgentModelOption[] = [
  option('openai', 'OpenAI', 'gpt-5-nano', 'GPT-5 nano'),
  option('openai', 'OpenAI', 'gpt-5-mini', 'GPT-5 mini'),
  option('anthropic', 'Anthropic', 'claude-sonnet-5', 'Claude Sonnet 5'),
  option('anthropic', 'Anthropic', 'claude-opus-5', 'Claude Opus 5'),
]

const offer = (
  tier: ModelTierOffer['tier'], provider: string, providerDisplayName: string, model: string, displayName: string,
): ModelTierCallerOffer => ({
  access: 'everyone', displayName, effort: 'medium', estimate: null, model, provider, providerDisplayName, selectable: true, tier,
})

/** `GET /api/v1/inference/tiers`: the levels the selected team is offered. */
export const MODEL_TIERS: ModelTierOffers = {
  referenceCredits: null,
  residency: 'global',
  residencySource: 'organisation_default',
  surchargePercent: 0,
  tiers: [
    offer('low', 'openai', 'OpenAI', 'gpt-5-nano', 'GPT-5 nano'),
    offer('medium', 'openai', 'OpenAI', 'gpt-5-mini', 'GPT-5 mini'),
    offer('high', 'anthropic', 'Anthropic', 'claude-sonnet-5', 'Claude Sonnet 5'),
    offer('max', 'anthropic', 'Anthropic', 'claude-opus-5', 'Claude Opus 5'),
  ],
}

// ─── Yours, and the picker ──────────────────────────────────────────────────

const mine = (index: number, name: string, overrides: Partial<AgentStoreMineRow>): AgentStoreMineRow => ({
  agentId: `d0000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  audience: null,
  avatarBackgroundColor: '#2f6f5e',
  avatarUrl: null,
  name,
  note: null,
  openVersion: null,
  role: 'Specialist',
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  status: 'draft',
  updatedAt: '2026-10-05T08:00:00.000Z',
  version: null,
  ...overrides,
})

const openVersion = (
  status: NonNullable<AgentStoreMineRow['openVersion']>['status'],
  toFix = 0,
  toDecide = 0,
): NonNullable<AgentStoreMineRow['openVersion']> => ({
  id: 'e0000000-0000-4000-8000-000000000001', number: 1, status, toDecide, toFix,
})

export const MINE_ROWS: AgentStoreMineRow[] = [
  mine(1, 'Refund Desk', { audience: 'global', status: 'listed', version: 3 }),
  mine(2, 'Ticket Triage', { openVersion: openVersion('draft', 3, 2) }),
  mine(3, 'Order Lookup', { openVersion: openVersion('draft') }),
  mine(4, 'Returns Helper', { audience: 'team', status: 'listed', version: 1 }),
  mine(5, 'Lead Qualifier', { openVersion: openVersion('in_review') }),
  mine(6, 'Proposal Writer', {
    note: 'Remove the customer story from the working rules.',
    openVersion: openVersion('changes_requested'),
  }),
  mine(7, 'Invoice Chaser', { openVersion: openVersion('preparing') }),
  mine(8, 'Contract Reader', { openVersion: openVersion('failed') }),
  mine(9, 'Meeting Notes', { audience: null, status: 'withdrawn', version: 2 }),
  mine(10, 'Price Watcher', { note: 'It sends prices to a fixed address.', status: 'removed', version: 1 }),
]

const publishable = (
  index: number,
  name: string,
  overrides: Partial<AgentStorePublishableAgent> = {},
): AgentStorePublishableAgent => ({
  agentId: `d0000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  listingAudience: null,
  listingStatus: null,
  name,
  notPublishableReason: null,
  openVersionStatus: null,
  publishable: true,
  role: 'Specialist',
  ...overrides,
})

export const PUBLISHABLE_AGENTS: AgentStorePublishableAgent[] = [
  publishable(1, 'Refund Desk', { listingAudience: 'global', listingStatus: 'listed', role: 'Support specialist' }),
  publishable(2, 'Ticket Triage', { openVersionStatus: 'draft', role: 'Support coordinator' }),
  publishable(11, 'Shipping Tracker', { role: 'Operations' }),
  publishable(12, 'Personal Assistant', { notPublishableReason: 'built_in', publishable: false }),
  publishable(13, 'Laptop Coder', { notPublishableReason: 'local_model', publishable: false }),
]
