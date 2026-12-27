import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import type { EmailDocumentShare } from '@nessie/schemas'

import type { OutboxItem } from '../src/facades/comms/outbox-model'
import { OUTBOX_FOLDS_KEY } from '../src/components/features/comms/outbox/outbox-folds'
import { initializeTestLocalization } from './support/localization-assertions.js'

await initializeTestLocalization()

/**
 * A prepared message reads message first, then the agent's reasoning — why
 * this recipient, what it found, the evidence — each folding on its own. A
 * fold is the device's habit: it holds on the next message, and storage that
 * cannot answer opens everything rather than breaking the reader.
 */
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/comms/outbox',
})
const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  MouseEvent: dom.window.MouseEvent,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  window: dom.window,
}

// Installed for as long as they are needed and then put back, as the suite
// shares one process with files that rely on Node's own globals.
const installDom = (storage: Storage | 'blocked' = dom.window.localStorage): (() => void) => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const globals: Record<string, PropertyDescriptor> = Object.fromEntries(Object.entries(domGlobals)
    .map(([key, value]) => [key, { configurable: true, value, writable: true }]))
  globals.localStorage = storage === 'blocked'
    ? { configurable: true, get: () => { throw new Error('SecurityError: storage is blocked') } }
    : { configurable: true, value: storage, writable: true }
  for (const [key, descriptor] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, descriptor)
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

// react-dom decides what the DOM supports when it is first evaluated.
const restoreAfterImport = installDom()
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { createMemoryRouter, MemoryRouter, RouterProvider } = await import('react-router-dom')
const { OutboxReader } = await import('../src/components/features/comms/outbox/OutboxReader.js')
const { EmailMediaNotice } = await import('../src/components/shared/email-composer/EmailMediaNotice.js')
const { EmailComposer } = await import('../src/components/shared/email-composer/EmailComposer.js')
const { MarkdownEditor } = await import('../src/components/shared/markdown-editor/MarkdownEditor.js')
const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { CommsEndpointSchema } = await import('@nessie/schemas')
const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { useDraft } = await import('../src/navigation/useDraft.js')
const { CommsEmailDraftDialog } = await import('../src/components/features/comms/CommsEmailDraftDialog.js')
const { NewCommsConversation } = await import('../src/components/features/comms/NewCommsConversation.js')
const { ConnectedMailCompose } = await import('../src/components/features/connected-mail/ConnectedMailCompose.js')
const { MessageFields } = await import('../src/components/features/comms/outreach/MessageFields.js')
const { emptyReplyDraft } = await import('../src/components/features/comms/reply-draft-state.js')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
restoreAfterImport()

const item = (id: string, name: string): OutboxItem => ({
  agent: { id: '00000000-0000-4000-8000-0000000000a1', name: 'Rush Sales' },
  agentMessage: { body: `Hi ${name}`, subject: 'A guest ale' }, canChange: true, canSend: true,
  channel: 'email',
  endpointId: '00000000-0000-4000-8000-0000000000f1',
  evidence: [{ detail: 'Docs', href: '/documents/notes', id: 'notes', kind: 'document', title: 'Research notes' }],
  findings: [{ evidenceId: 'notes', text: 'Free house with a guest line.' }],
  from: 'sales@rush.example', id, message: { body: `Hi ${name}`, subject: 'A guest ale' },
  preparedAt: '2026-11-09T09:00:00.000Z', reason: 'Close to the brewery.',
  recipient: { address: `${id}@pub.example`, business: `The ${name}`, name, role: 'Landlord', seed: id },
  requestId: '00000000-0000-4000-8000-0000000000e1', requestTitle: 'Pubs', revision: 0, rewritten: false,
  status: 'to_review',
})
const noop = () => undefined
const actions = {
  onChange: noop, onRestore: noop, onSchedule: async () => true, onSend: noop,
  onSendBack: async () => true, onSkip: noop, onUnschedule: noop,
}

const mount = async (container: HTMLElement, open: OutboxItem) => {
  const root = createRoot(container)
  const queries = new QueryClient({ defaultOptions: { queries: { enabled: false, gcTime: Infinity } } })
  const client = createApiClient({ baseUrl: '', token: 'fixture' })
  const reader = h(OutboxReader, {
    actions, item: open, key: open.id, now: Date.parse('2026-11-09T10:00:00.000Z'), othersWaiting: 0,
  })
  await act(async () => {
    root.render(h(QueryClientProvider, { client: queries },
      h(AuthSessionContext.Provider, { value: { me: null, token: null } as never },
        h(ApiClientProvider, { client }, h(MemoryRouter, null, reader)))))
  })
  return root
}
/** Unmount, then give the rich email editor its moment to destroy itself while the DOM is still here. */
const unmount = async (root: { unmount: () => void }) => {
  await act(async () => root.unmount())
  await new Promise((resolve) => setTimeout(resolve, 20))
}
const fold = (container: HTMLElement, name: string) => {
  const details = container.querySelector<HTMLDetailsElement>(`[data-testid="outbox-fold-${name}"]`)
  assert.ok(details, `the ${name} fold is drawn`)
  return details
}
const openFolds = (container: HTMLElement) =>
  ['reason', 'findings', 'evidence'].filter((name) => fold(container, name).open)

test('enabling Insert for a rich email body leaves the original draft untouched', async (t) => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  const root = createRoot(container)
  const media = {
    DocumentPicker: () => null,
    check: async () => ({ documents: [], refusals: [] }),
    previewLink: async () => ({ attachmentId: 'preview', title: null }),
    uploadPicture: async () => ({ id: 'picture' }),
  }
  const body = { label: 'Email body', onChange: () => assert.fail('Unexpected edit'), value: 'Hi a@pub.example' }
  const render = async (props: Partial<Parameters<typeof EmailComposer>[0]>) => {
    await act(async () => root.render(h(EmailComposer, { body, fields: [], media, ...props })))
    return container.querySelector('[role="group"][aria-label="Insert"]')
  }
  try {
    const rich = await render({})
    assert.deepEqual([...rich?.querySelectorAll('button') ?? []].map((button) => button.textContent),
      ['Picture', 'Video', 'Document'])
    assert.equal(await render({ media: undefined }), null)
    assert.equal(await render({ disabled: true }), null)
    assert.equal(await render({ body: { ...body, format: 'plain' } }), null)
    assert.equal(await render({ body: { ...body, onChange: undefined } }), null)
  } finally { await unmount(root) }
})

test('the real compose surfaces offer Insert only when their channel supports rich email', async (t) => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const id = '11111111-1111-4111-8111-111111111111'
  const address = 'sales@rush.example'
  const api = { ...createApiClient({ baseUrl: '', token: 'fixture' }),
    get: async () => { throw new Error('This test has no server reads') } }
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false },
    mutations: { gcTime: Infinity } } })
  const session = { token: 'fixture', me: { context: { organizationId: id }, user: { id } } } as never
  const endpoint = CommsEndpointSchema.parse({
    id, teamId: id, address, label: 'Sales', provider: 'email', mailboxConnectionId: null,
    status: 'active', canRead: true, canReply: true, canSync: true, canManage: true,
    historyComplete: true, historyTruncated: false, activatedAt: null, health: 'healthy',
    syncHealthCode: 'healthy', lastSyncAttemptAt: null, lastSyncedAt: null,
  })
  const DraftWithAi = () => {
    const draft = useDraft(null, { initial: { ...emptyReplyDraft(), aiEmail: {
      mailboxAddress: address, body: 'Hi Sarah', to: ['sarah@pub.example'], subject: 'A guest ale',
      expectedRevision: 1, expectedSendFenceRevision: 1, streamId: id, inReplyToMessageId: id,
    } } })
    return h(CommsEmailDraftDialog, { attachments: null, draft, open: true,
      pending: false, error: null, onClose: noop, onSend: noop })
  }
  const render = (surface: React.ReactNode) => {
    const router = createMemoryRouter([{ path: '*', element: h(LocalBackProvider, null, surface) }])
    return act(async () => root.render(
      h(QueryClientProvider, { client: queries },
        h(AuthSessionContext.Provider, { value: session },
          h(ApiClientProvider, { client: api }, h(RouterProvider, { router })))),
    ))
  }
  const showsInsert = () => Boolean(dom.window.document.body.querySelector('[role="group"][aria-label="Insert"]'))
  try {
    await render(h(NewCommsConversation, { senders: [endpoint] }))
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="New email"]')?.click())
    assert.equal(showsInsert(), true, 'Clients New email')
    await render(h(DraftWithAi))
    assert.equal(showsInsert(), true, 'Draft with AI')
    for (const source of ['mailbox', 'gmail'] as const) {
      await render(h(ConnectedMailCompose, { key: source, address: { accountId: id, source }, onSent: noop,
        account: { id, address, source, label: address, scope: 'personal', status: 'active',
          canRead: true, canCompose: true, canSend: true } }))
      assert.equal(showsInsert(), source === 'mailbox', source)
    }
    await render(h(MessageFields, { channel: 'email', errors: false, onChange: noop,
      templates: { data: [], isError: false, isLoading: false, refetch: noop },
      value: { body: 'Hi {{first_name}}', subject: 'A guest ale', templateId: null } }))
    assert.equal(showsInsert(), false, 'Outreach')
  } finally {
    await unmount(root)
    queries.clear()
    container.remove()
  }
})

test('selecting a rich picture offers its four actions and writes the play fragment', async (t) => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const source = '/api/attachments/11111111-1111-4111-8111-111111111111'
  let markdown = ''
  try {
    await act(async () => root.render(h(MarkdownEditor, {
      ariaLabel: 'Email body',
      editorRef: (editor) => { editor?.commands.setNodeSelection(1) },
      onChange: (value) => { markdown = value },
      pictureControls: true,
      value: `[![Description](${source})](https://example.com)`,
    })))
    const toolbar = container.querySelector('[aria-label="Picture actions"]')
    const controls = [...toolbar?.querySelectorAll('button') ?? []]
    assert.deepEqual(controls.map((button) => button.textContent), ['Change link', 'Describe the picture', 'Remove'])
    const toggle = container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Show a play button"]')
    assert.equal(toggle?.getAttribute('aria-checked'), 'false')
    await act(async () => toggle?.click())
    assert.equal(toggle?.getAttribute('aria-checked'), 'true')
    assert.equal(markdown, `[![Description](${source}#play)](https://example.com)`)
  } finally {
    await unmount(root)
    container.remove()
  }
})

test('Outbox summarizes the checked sharing states and explains blocked and pending sends', async (t) => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  const root = createRoot(container)
  const text = async (documents: EmailDocumentShare[], pending = false) => {
    await act(async () => root.render(h(EmailMediaNotice, { summarizeSharing: true,
      review: { report: { documents, refusals: [] }, pending, sendProblems: [], blocked: false, failed: false } })))
    return container.textContent
  }
  const withState = (state: EmailDocumentShare['state']): EmailDocumentShare[] =>
    [{ pageId: 'document', state, title: 'Price list' }]
  try {
    assert.match(await text(withState('willShare')) ?? '', /anyone with the link can open Price list/)
    assert.match(await text(withState('cannotShare')) ?? '', /can’t share Price list.*someone who can edit it in Documents/)
    assert.match(await text(withState('unavailable')) ?? '', /Price list is no longer in Documents.*Remove it from the email/)
    assert.match(await text([], true) ?? '', /Checking whether these can be shared/)
    assert.equal(await text([]), '')
    assert.equal(await text(withState('shared')), '')
  } finally { await unmount(root) }
})

test('the message comes before the reasoning, addressed, with every part open', async (t) => {
  t.after(installDom())
  dom.window.localStorage.clear()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = await mount(container, item('crown', 'Sarah Mills'))
  try {
    const text = container.textContent ?? ''
    const at = (needle: string) => {
      const index = text.indexOf(needle)
      assert.ok(index >= 0, `"${needle}" is on the page`)
      return index
    }
    const recipient = container.querySelector<HTMLInputElement>('input[id$="-to"]')
    const subject = container.querySelector<HTMLInputElement>('input[id$="-subject"]')
    assert.ok(recipient && subject)
    assert.equal(recipient.value, 'crown@pub.example')
    assert.ok(recipient.compareDocumentPosition(subject) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
      'the recipient comes before the words')
    assert.ok(at('sales@rush.example') < at('Subject'))
    assert.ok(at('Subject') < at('Why this message'), 'the message comes before the reasoning')
    assert.ok(at('Why Rush Sales chose them') < at('What it found'))
    assert.ok(at('What it found') < at('Evidence (1)'))
    assert.deepEqual(openFolds(container), ['reason', 'findings', 'evidence'])
    // The fold is a native disclosure: its summary is the keyboard-reachable control.
    assert.equal(fold(container, 'findings').querySelector('summary')?.textContent, 'What it found')
    // The email is the shared composer; Send back to agent is the tier between Don’t send and Send.
    assert.ok(container.querySelector('[data-testid="outbox-email"] .admin-markdown-editor'))
    const buttons = [...container.querySelectorAll('button')]
    const named = (label: string) => buttons.find((button) => button.textContent === label)
    assert.match(named('Send back to agent…')?.className ?? '', /admin-button-tinted/)
    assert.match(named('Don’t send')?.className ?? '', /admin-button-secondary/)
    assert.match(named('Send email')?.className ?? '', /admin-button-primary/)
  } finally {
    await unmount(root)
    container.remove()
  }
})

test('a person can review a follow-up prepared in the Inbox without an agent or request', async (t) => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  t.after(() => container.remove())
  const followup: OutboxItem = {
    ...item('crown', 'Sarah Mills'),
    agent: null,
    agentMessage: null,
    evidence: [],
    findings: [],
    reason: '',
    requestId: null,
    requestTitle: null,
  }
  const root = await mount(container, followup)
  try {
    assert.equal(container.querySelector('input[id$="-to"]'), null)
    assert.match(container.textContent ?? '', /crown@pub\.example/)
    const labels = Array.from(container.querySelectorAll('button'), (button) => button.textContent)
    assert.ok(labels.includes('Send email'))
    assert.ok(labels.includes('Don’t send'))
    assert.ok(!labels.includes('Send back to agent…'))
    assert.doesNotMatch(container.textContent ?? '', /Rush Sales|Why this message|undefined|\bnull\b/)
  } finally {
    await unmount(root)
  }
})

test('a part folded on one message stays folded on the next and after a reload', async (t) => {
  t.after(installDom())
  dom.window.localStorage.clear()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  let root = await mount(container, item('crown', 'Sarah Mills'))
  try {
    const findings = fold(container, 'findings')
    await act(async () => {
      findings.open = false
      findings.dispatchEvent(new dom.window.Event('toggle'))
    })
    assert.deepEqual(openFolds(container), ['reason', 'evidence'])
    assert.deepEqual(JSON.parse(dom.window.localStorage.getItem(OUTBOX_FOLDS_KEY) ?? 'null'), ['findings'])

    await unmount(root)
    root = await mount(container, item('forge', 'Tom Hale'))
    assert.equal(container.querySelector<HTMLInputElement>('input[id$="-to"]')?.value, 'forge@pub.example')
    assert.deepEqual(openFolds(container), ['reason', 'evidence'], 'the next message keeps the fold')

    const reopened = fold(container, 'findings')
    await act(async () => {
      reopened.open = true
      reopened.dispatchEvent(new dom.window.Event('toggle'))
    })
    assert.deepEqual(JSON.parse(dom.window.localStorage.getItem(OUTBOX_FOLDS_KEY) ?? 'null'), [])
  } finally {
    await unmount(root)
    container.remove()
  }
})

test('storage that refuses every call opens every part and still folds in place', async (t) => {
  t.after(installDom('blocked'))
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = await mount(container, item('crown', 'Sarah Mills'))
  try {
    assert.deepEqual(openFolds(container), ['reason', 'findings', 'evidence'])
    const evidence = fold(container, 'evidence')
    await act(async () => {
      evidence.open = false
      evidence.dispatchEvent(new dom.window.Event('toggle'))
    })
    assert.deepEqual(openFolds(container), ['reason', 'findings'])
  } finally {
    await unmount(root)
    container.remove()
  }
})

test('a rewritten draft without a version number keeps the review note inside its closed history', async (t) => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  const note = 'Invite them to a tasting.'
  const root = await mount(container, {
    ...item('crown', 'Sarah Mills'), rewritten: true,
    sentBack: { at: '2026-11-09T09:15:00.000Z', by: 'Alex Example', note },
  })
  try {
    const history = [...container.querySelectorAll('details')].find(details =>
      details.querySelector('summary')?.textContent === 'Revision history')
    assert.ok(history)
    assert.equal(history.open, false)
    assert.equal(container.textContent?.includes(note), false)
    await act(async () => {
      history.open = true
      history.dispatchEvent(new dom.window.Event('toggle'))
    })
    assert.equal(history.querySelector('blockquote')?.textContent, note)
  } finally { await unmount(root) }
})

test('a human follow-up opens without an agent or request and keeps its revision history', async (t) => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const human = Object.assign(item('followup', 'Jo Bell'), {
    agent: null, agentMessage: null, requestId: null, requestTitle: null, contentVersion: 2,
  })
  const root = await mount(container, human)
  try {
    assert.match(container.textContent ?? '', /Revision history/u)
    assert.doesNotMatch(container.textContent ?? '', /Why this message|Send back to agent/u)
    assert.equal(container.querySelector('details')?.open, false)
  } finally {
    await unmount(root)
    container.remove()
  }
})

test('a reader who cannot change a message sees it, one line saying who can, and no control', async (t) => {
  t.after(installDom())
  dom.window.localStorage.clear()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const states: OutboxItem[] = [
    { ...item('crown', 'Sarah Mills'), canChange: false, canSend: false },
    { ...item('forge', 'Tom Hale'), canChange: false, canSend: false, status: 'skipped',
      skipped: { at: '2026-11-09T09:30:00.000Z', by: 'Ondrej' } },
    { ...item('mill', 'Ann Lee'), canChange: false, canSend: false, status: 'with_agent',
      sentBack: { at: '2026-11-09T09:30:00.000Z', by: 'Ondrej', note: 'Shorter' } },
    { ...item('bell', 'Jo Bell'), canChange: false, canSend: false, status: 'scheduled',
      scheduled: { at: '2026-11-10T09:30:00.000Z', by: 'Ondrej' } },
  ]
  try {
    for (const open of states) {
      const root = await mount(container, open)
      try {
        assert.match(container.textContent ?? '',
          /You can read these messages\. Someone who answers this channel can change and send them\./u)
        const controls = [...container.querySelectorAll('button')].map((button) => button.textContent ?? '')
          .filter((label) => /Don’t send|Send|Schedule|Take back|Restore|Unschedule/u.test(label))
        assert.deepEqual(controls, [], `${open.status}: no control the reader cannot use`)
      } finally {
        await unmount(root)
      }
    }
  } finally {
    container.remove()
  }
})

test('a stale human follow-up links its conversation and has no agent or send actions', async t => {
  t.after(installDom())
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const conversationId = crypto.randomUUID()
  const root = await mount(container, { ...item('forge', 'Tom Hale'), agent: null, agentMessage: null,
    requestId: null, requestTitle: null, staleFollowupConversationId: conversationId })
  try {
    assert.equal(container.querySelector('a[href]')?.getAttribute('href'), `/comms/conversations/${conversationId}`)
    assert.equal(container.querySelector('[data-testid="outbox-fold-reason"]'), null)
    const buttons = [...container.querySelectorAll('button')]
    assert.ok(!buttons.some(button => /send back|restore agent/i.test(button.textContent ?? '')))
    assert.ok(buttons.some(button => /send email/i.test(button.textContent ?? '') && button.disabled))
    assert.ok(buttons.some(button => button.textContent === 'Don’t send' && !button.disabled))
  } finally {
    await unmount(root)
    container.remove()
  }
})

for (const provider of ['email', 'sms'] as const) {
  test(`Inbox prepares ${provider} replies after a context change and replays a lost response`, async t => {
    t.after(installDom())
    dom.window.localStorage.clear()
    const { ApiClientProvider, ApiClientError } = await import('@nessie/client-core')
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
    const { useLocation } = await import('react-router-dom')
    const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
    const { CommsConversationComposer } = await import('../src/components/features/comms/CommsConversationComposer.js')
    const { customerCommsKeys } = await import('../src/facades/comms/keys.js')
    const { commsReplyWindowNone } = await import('@nessie/schemas')
    const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context.js')
    activateTeamContent({ apiOrigin: 'http://localhost', organizationId: 'org', teamId: 'team', userId: 'user' })
    t.after(retireTeamContent)
    const id = crypto.randomUUID()
    const endpointId = crypto.randomUUID()
    const streamId = crypto.randomUUID()
    const inbound = crypto.randomUUID()
    const prepared = crypto.randomUUID()
    const requests: { path: string; body: Record<string, unknown> }[] = []
    const api = { post: async (path: string, body: Record<string, unknown>) => {
      requests.push({ path, body })
      if (requests.length === 1) throw new ApiClientError('Changed', 'REPLY_CONTEXT_CHANGED', 409)
      if (requests.length === 2) throw new Error('response lost')
      return { id: prepared }
    } }
    const query = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false },
      mutations: { gcTime: Infinity } } })
    query.setQueryData(customerCommsKeys.endpoints(), { endpoints: [{ id: endpointId, canReply: true,
      provider, label: 'Sales', teamId: '' }] })
    const conversation = { id, endpointId, revision: 4, sendFenceRevision: 2, topic: 'Order',
      permissions: { canReply: false, canNote: true },
        streams: [{ id: streamId, endpointId, provider, outboxReplyAnchorId: inbound,
        customerAddress: provider === 'sms' ? '+12025550111' : 'customer@example.com',
        replyWindow: commsReplyWindowNone(), replyLimit: null }] }
    const messages = [{ kind: 'inbound', id: crypto.randomUUID(), streamId, occurredAt: '2026-11-09T10:00:00.000Z', deletedByCustomer: true }]
    const Route = () => h('output', null, useLocation().pathname)
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)
    const render = () => act(async () => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: query },
      h(AuthSessionContext.Provider, { value: { token: null } as never },
        h(ApiClientProvider, { client: api as never }, h(Route),
          h(CommsConversationComposer, { clientLanguagePolicy: null, conversation: conversation as never,
            messages: messages as never })))))))
    const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent === label)
    try {
      await render()
      assert.equal(button('Prepare in Outbox'), undefined)
      conversation.permissions.canReply = true
      await render()
      assert.equal(button('Prepare in Outbox')?.disabled, true)
      const editor = container.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, 'Following up')
        editor.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
      assert.equal(button('Prepare in Outbox')?.disabled, false)
      await act(async () => button('Prepare in Outbox')!.click())
      assert.equal(editor.value, 'Following up')
      assert.equal(requests.length, 1)
      assert.equal(requests[0]!.path, `/api/v1/comms/conversations/${id}/outbox-drafts`)
      assert.deepEqual(requests[0]!.body, { streamId, inReplyToMessageId: inbound, expectedRevision: 4,
        expectedSendFenceRevision: 2, message: { body: 'Following up' }, idempotencyKey: requests[0]!.body.idempotencyKey })
      assert.match(String(requests[0]!.body.idempotencyKey), /^[a-f0-9-]{36}$/)
      assert.equal(editor.disabled, false)
      assert.match(container.querySelector('[role="alert"]')?.textContent ?? '', /conversation changed/i)
      conversation.revision++
      await render()
      await act(async () => button('Prepare in Outbox')!.click())
      assert.equal(editor.value, 'Following up')
      assert.equal(requests[1]!.body.expectedRevision, 5)
      assert.notEqual(requests[0]!.body.idempotencyKey, requests[1]!.body.idempotencyKey)
      await act(async () => button('Check prepared draft')!.click())
      assert.deepEqual(requests[2], requests[1])
      assert.equal(container.querySelector('output')?.textContent, `/comms/outbox/${prepared}`)
    } finally {
      await unmount(root)
      query.clear()
      container.remove()
    }
  })
}
