import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'

import type { OutboxItem } from '../src/components/features/comms/outbox/outbox-model'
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
const { MemoryRouter } = await import('react-router-dom')
const { OutboxReader } = await import('../src/components/features/comms/outbox/OutboxReader.js')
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
  await act(async () => {
    root.render(h(MemoryRouter, null, h(OutboxReader, {
      actions, item: open, key: open.id, now: Date.parse('2026-11-09T10:00:00.000Z'), othersWaiting: 0,
    })))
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
    // The email is the shared composer; Send back to agent is the tier between Skip and Send.
    assert.ok(container.querySelector('[data-testid="outbox-email"] .admin-markdown-editor'))
    const buttons = [...container.querySelectorAll('button')]
    const named = (label: string) => buttons.find((button) => button.textContent === label)
    assert.match(named('Send back to agent…')?.className ?? '', /admin-button-tinted/)
    assert.match(named('Skip')?.className ?? '', /admin-button-secondary/)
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
    assert.ok(labels.includes('Skip'))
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
          .filter((label) => /Skip|Send|Schedule|Take back|Restore|Unschedule/u.test(label))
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
    assert.ok(buttons.some(button => /skip/i.test(button.textContent ?? '') && !button.disabled))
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
      assert.equal(requests[0]!.path, `/api/comms/conversations/${id}/outbox-drafts`)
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
