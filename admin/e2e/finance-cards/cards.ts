import type {
  AgentCardChoiceBlock,
  AgentCardPresenter,
  AgentTodoRecord,
  AgentTodoStepRecord,
} from '@nessie/schemas'

/**
 * The cards and checklists the finance-cards fixture serves. They are the
 * shapes the viewer-scoped presenter returns, so everything drawn from them
 * is the product's own renderer.
 */

const AGENT_ID = '88888888-8888-4888-8888-888888888888'
const THREAD_ID = '55555555-5555-4555-8555-555555555555'
const ORG_ID = '00000000-0000-4000-8000-000000000001'

let serial = 0
const id = (): string => {
  serial += 1
  return `77777777-7777-4777-8777-${String(serial).padStart(12, '0')}`
}

const base = (title: string, overrides: Partial<AgentCardPresenter>): AgentCardPresenter => ({
  action: 'respond',
  actions: [
    { key: 'answer', label: 'Send', style: 'primary', submits: true },
    { key: 'skip', label: 'Skip', style: 'secondary', submits: false },
  ],
  agentId: AGENT_ID,
  agentName: 'CFO',
  blocks: [],
  browserLogin: null,
  cardId: id(),
  expiresAt: null,
  messageId: id(),
  resolution: null,
  service: null,
  status: 'open',
  threadId: THREAD_ID,
  title,
  waitingFor: ['Ondrej Rafaj'],
  ...overrides,
})

export const permissionReviewCard = base('Review automatic replies', {
  agentName: 'Personal Assistant',
  blocks: [{ type: 'fields', items: [{ label: 'From', value: 'business@example.test' },
    { label: 'Only reply to', value: 'hello@deepwater.test' },
    { label: 'Project information', value: 'Project decisions' }] },
  { type: 'text', markdown: 'Review the saved instructions and duration before allowing them.' }],
  actions: [{ key: 'review', label: 'Review permission', style: 'primary', submits: false,
    href: '/admin/automations/triggers/60000000-0000-4000-8000-000000000710' }],
})

export const portraitCards = {
  portrait: base('What would you like me to look like?', {
    agentName: 'Personal Assistant',
    blocks: [{ type: 'portrait', locked: false, styles: ['photo', 'illustrated', 'character', 'abstract'] }],
    actions: [
      { key: 'default', label: 'Use default', style: 'secondary', submits: false },
      { key: 'generate', label: 'Generate avatar', style: 'primary', submits: true },
    ],
    portrait: { self: true, targetName: 'Personal Assistant' },
  }),
}

const treatment: AgentCardChoiceBlock = {
  key: 'treatment',
  label: 'How should I treat purchases from Screwfix?',
  mode: 'single',
  options: [
    { label: 'Business', value: 'business' },
    { label: 'Personal', value: 'personal' },
    { label: 'Ask each time', value: 'ask' },
  ],
  type: 'choice',
}

const account: AgentCardChoiceBlock = {
  key: 'account',
  label: 'Which account do small tools go to?',
  mode: 'single',
  options: [
    { description: 'What your accountant used last year', label: '429 — General expenses', value: '429' },
    { description: 'Kept apart from materials', label: '473 — Small tools and equipment', value: '473' },
    { description: 'Only if they are resold', label: '310 — Cost of goods sold', value: '310' },
  ],
  type: 'choice',
}

const purchases: AgentCardChoiceBlock = {
  key: 'business_items',
  label: 'Which of these are business expenses?',
  mode: 'multiple',
  options: [
    { description: 'Screwfix, 14 March 2024', label: 'Makita drill — £189.00', value: 'drill' },
    { description: 'Amazon, 2 April 2024', label: 'Garden hose — £24.99', value: 'hose' },
    { description: 'Amazon, 9 April 2024', label: 'Printer ink — £41.50', value: 'ink' },
    { description: 'Toolstation, 21 April 2024', label: 'Work boots — £64.00', value: 'boots' },
  ],
  type: 'choice',
}

export const cards = {
  customerQuestion: base('Answer for a customer', {
    clientsQuestion: true, agentName: 'Support', waitingFor: [],
    subtitle: 'Share only the answer you intend this customer to receive.',
    blocks: [
      { type: 'fields', items: [{ label: 'Customer', value: 'book-customer@example.test' },
        { label: 'Received by', value: 'support@example.test' }, { label: 'Subject', value: 'Signed book request' }] },
      { type: 'text', markdown: 'Máme podepsanou Babičku skladem? Odpověď je pro tohoto zákazníka.' },
      { type: 'details', summary: 'Customer’s message', blocks: [{ type: 'text', markdown: 'Máte podepsanou Babičku? pls check ty' }] },
      { type: 'input', key: 'answer', label: 'Answer to share with this customer', input: 'textarea',
        required: true, maxLength: 4000 },
    ], actions: [{ key: 'share_answer', label: 'Share answer', style: 'primary', submits: true }],
  }),
  quickChips: base('A supplier I have not seen before', {
    blocks: [treatment],
    message: 'Screwfix appears 37 times this quarter. Tell me once and I will write it into the rulebook.',
  }),
  quickRows: base('An account code I cannot determine', { blocks: [account] }),
  formMultiple: base('Four purchases need your decision', { blocks: [purchases] }),
  formMixed: base('Foreign VAT on an AliExpress order', {
    blocks: [
      {
        key: 'vat',
        label: 'The invoice shows Chinese VAT. What should I do with it?',
        mode: 'single',
        options: [
          { label: 'Treat as no VAT', value: 'none' },
          { label: 'Leave it out', value: 'skip' },
        ],
        type: 'choice',
      },
      { input: 'text', key: 'note', label: 'Note', type: 'input' },
    ],
  }),
  noOwnAnswer: base('Period', {
    blocks: [{
      allowOwnAnswer: false,
      key: 'period',
      label: 'Which VAT quarter should I rebuild first?',
      mode: 'single',
      options: [
        { label: 'Jan–Mar 2024', value: 'q1' },
        { label: 'Apr–Jun 2024', value: 'q2' },
      ],
      type: 'choice',
    }],
  }),
  refused: base('A card whose press the server refuses', { blocks: [treatment] }),
  notRespondent: base('Someone else is asked', { action: 'none', blocks: [treatment] }),
  answeredPress: base('Four purchases need your decision', {
    action: 'none',
    blocks: [purchases],
    resolution: {
      actionKey: 'answer',
      actionLabel: 'Send',
      at: '2026-10-05T13:02:00.000Z',
      byName: 'Ondrej Rafaj',
      byUserId: '66666666-6666-4666-8666-666666666666',
      ownAnswers: { business_items: 'the boots are half and half' },
      secrets: {},
      values: { business_items: ['drill', 'ink'] },
    },
    status: 'resolved',
  }),
  answeredChat: base('A supplier I have not seen before', {
    action: 'none',
    blocks: [treatment],
    chatAnswer: { at: '2026-10-05T13:04:00.000Z', byName: 'Ondrej Rafaj' },
    status: 'resolved',
  }),
  closedChat: base('Password for www.amazon.co.uk', {
    action: 'none',
    actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
    blocks: [{ destinationLabel: 'www.amazon.co.uk', key: 'password', label: 'Amazon password', type: 'secret' }],
    chatAnswer: { at: '2026-10-05T13:06:00.000Z', byName: 'Ondrej Rafaj' },
    status: 'cancelled',
  }),
  expired: base('A supplier I have not seen before', { action: 'none', blocks: [treatment], status: 'expired' }),
} satisfies Record<string, AgentCardPresenter>

const HOME_CHANNEL_ID = '22222222-2222-4222-8222-222222222222'

const signIn = (overrides: Partial<NonNullable<AgentCardPresenter['browserLogin']>>) => ({
  channelId: HOME_CHANNEL_ID,
  doorway: 'here' as const,
  mode: 'session' as const,
  service: 'Amazon, eBay and Screwfix',
  session: 'personal' as const,
  sites: [
    { host: 'www.amazon.co.uk', label: 'Amazon' },
    { host: 'www.ebay.co.uk', label: 'eBay' },
    { host: 'www.screwfix.com', label: 'Screwfix' },
  ],
  state: 'waiting' as const,
  ...overrides,
})

const signInCard = (overrides: Partial<AgentCardPresenter>): AgentCardPresenter =>
  base('Sign in to Amazon, eBay and Screwfix', {
    actions: [{ key: 'done', label: 'Done', style: 'primary', submits: true }],
    blocks: [{ markdown: 'This needs a sign-in to Amazon, eBay and Screwfix in your personal browser.', type: 'text' }],
    browserLogin: signIn({}),
    subtitle: 'To read your order history',
    ...overrides,
  })

/** The sign-in card in each state of the hand-off, and the secure field's two deliveries. */
export const handoffCards = {
  signInWaiting: signInCard({
    message: 'I need you signed in to three shops before I can read your orders. I have opened each sign-in page.',
  }),
  signInReady: signInCard({ browserLogin: signIn({ state: 'signed_in' }) }),
  signInTeam: signInCard({
    blocks: [{ markdown: 'This needs a sign-in to Xero in the team browser.', type: 'text' }],
    browserLogin: signIn({ channelId: null, doorway: 'self', service: 'Xero', session: 'team', sites: [], state: 'open' }),
    title: 'Sign in to Xero',
  }),
  signInRefused: signInCard({}),
  signInDone: signInCard({
    action: 'none',
    resolution: {
      actionKey: 'done',
      actionLabel: 'Done',
      at: '2026-10-05T13:10:00.000Z',
      byName: 'Ondrej Rafaj',
      byUserId: '66666666-6666-4666-8666-666666666666',
      secrets: {},
      values: {},
    },
    status: 'resolved',
  }),
  securePage: base('Password for www.amazon.co.uk', {
    actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
    blocks: [{
      delivery: 'page',
      destinationLabel: 'www.amazon.co.uk',
      key: 'password',
      label: 'Amazon password',
      type: 'secret',
    }],
    message: 'Amazon is asking for your password again before it will show the order details.',
  }),
  secureStore: base('Your Xero app', {
    actions: [{ key: 'send', label: 'Save', style: 'primary', submits: true }],
    blocks: [{
      delivery: 'store',
      destinationLabel: 'Xero',
      key: 'client_secret',
      label: 'Client secret',
      type: 'secret',
    }],
  }),
  handoffBar: signInCard({}),
} satisfies Record<string, AgentCardPresenter>

export const HANDOFF = { agentId: AGENT_ID, channelId: HOME_CHANNEL_ID, threadId: THREAD_ID }

const TODO_ID = '44444444-4444-4444-8444-444444444444'

const step = (
  sequence: number,
  title: string,
  status: AgentTodoStepRecord['status'],
  extra: Partial<AgentTodoStepRecord> = {},
): AgentTodoStepRecord => ({
  completedAt: status === 'completed' ? '2026-10-05T12:30:00.000Z' : null,
  id: `33333333-3333-4333-8333-${String(sequence).padStart(12, '0')}`,
  instructions: '',
  key: `step-${sequence}`,
  note: null,
  sequence,
  status,
  title,
  todoId: TODO_ID,
  updatedByActorId: null,
  updatedByActorType: status === 'pending' ? null : 'agent',
  ...extra,
})

export const runningTodo: AgentTodoRecord = {
  activeRunId: null,
  // The record schemas brand their ids; a fixture's are plain strings.
  agentId: AGENT_ID as AgentTodoRecord['agentId'],
  completedAt: null,
  createdAt: '2026-10-05T12:00:00.000Z',
  createdByUserId: null,
  id: TODO_ID,
  organizationId: ORG_ID as AgentTodoRecord['organizationId'],
  status: 'running',
  steps: [
    step(0, 'Sweep Gmail for receipts', 'completed', { progress: { done: 212, unit: 'found' } }),
    step(1, 'Amazon orders', 'completed', { progress: { done: 148, total: 148 } }),
    step(2, 'eBay orders', 'running', {
      note: 'Three invoice downloads timed out; I will retry them at the end.',
      progress: { done: 37, failed: 3, total: 61 },
    }),
    step(3, 'Cursor invoices', 'failed', {
      note: 'Cursor sends no invoice emails and its portal needs a sign-in.',
      progress: { done: 0, failed: 12, total: 12 },
    }),
    step(4, 'AliExpress orders', 'skipped'),
    step(5, 'Screwfix orders', 'pending'),
    step(6, 'Toolstation orders', 'pending'),
    step(7, 'Sort business from personal', 'pending'),
    step(8, 'Ask about unknown suppliers', 'pending'),
    step(9, 'Create draft bills in Xero', 'pending'),
    step(10, 'Report what is left for you', 'pending'),
  ],
  templateId: null,
  templateVersion: null,
  threadId: THREAD_ID as AgentTodoRecord['threadId'],
  title: 'VAT catch-up 2023–25',
  triggerId: null,
  updatedAt: '2026-10-05T12:45:00.000Z',
  visibility: 'team',
}

export const completedTodo: AgentTodoRecord = {
  ...runningTodo,
  completedAt: '2026-10-05T13:30:00.000Z',
  status: 'completed',
  steps: [
    step(0, 'Sweep Gmail for receipts', 'completed', { progress: { done: 212, unit: 'found' } }),
    step(1, 'Amazon orders', 'completed', { progress: { done: 148, total: 148 } }),
    step(2, 'Create draft bills in Xero', 'completed', { progress: { done: 1204, failed: 2, total: 1206 } }),
  ],
  title: 'VAT catch-up, first quarter',
}
