import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NATIVE_STACK_COMMIT_TIMEOUT_MS,
  __resetNativeStack,
  isClientsStackRoute,
  publishNativeStackState,
  requestNativeStackChange,
} from '../src/navigation/native-stack'
import {
  nativeClientsSections, nativeStackForm, supportsNativeChat, supportsNativeStack,
} from '../src/lib/native-shell'

// The page side of the native stack handoff: it says which layer follows, holds
// the present one, and swaps exactly once.
type Posted = { type: string; id?: number; [key: string]: unknown }
type StackWindow = {
  ReactNativeWebView: { postMessage: (data: string) => void }
  __nessieStackCommit?: (id: number) => void
}

const withShell = async (run: (posted: Posted[], shell: StackWindow) => Promise<void> | void): Promise<void> => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const posted: Posted[] = []
  const shell: StackWindow = { ReactNativeWebView: { postMessage: (data) => posted.push(JSON.parse(data) as Posted) } }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: shell, writable: true })
  __resetNativeStack()
  try {
    await run(posted, shell)
  } finally {
    __resetNativeStack()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

const change = { direction: 'forward', from: 'projects:0:projects', to: 'projects:1:project' } as const

test('a change is announced, held, and swapped on the shell\'s commit', () => withShell((posted, shell) => {
  let swaps = 0
  requestNativeStackChange(change, () => { swaps += 1 })
  assert.deepEqual(posted, [{ type: 'nessie:stack-change', id: 1, ...change }])
  assert.equal(swaps, 0, 'the outgoing layer stays until the shell has its picture')
  shell.__nessieStackCommit?.(1)
  assert.equal(swaps, 1)
  assert.deepEqual(posted.at(-1), { type: 'nessie:stack-painted', id: 1 }, 'the shell hears when the layer is drawn')
  shell.__nessieStackCommit?.(1)
  assert.equal(swaps, 1, 'a repeated commit swaps nothing')
}))

test('a shell that never answers does not strand the page', () => withShell(async () => {
  let swaps = 0
  requestNativeStackChange(change, () => { swaps += 1 })
  await new Promise((resolve) => setTimeout(resolve, NATIVE_STACK_COMMIT_TIMEOUT_MS + 60))
  assert.equal(swaps, 1)
}))

test('a superseded change never swaps, and each change has its own id', () => withShell(async (posted, shell) => {
  let first = 0
  let second = 0
  const cancel = requestNativeStackChange(change, () => { first += 1 })
  cancel()
  requestNativeStackChange({ ...change, to: 'projects:2:ticket' }, () => { second += 1 })
  assert.deepEqual(posted.map(message => message.id), [1, 2])
  shell.__nessieStackCommit?.(1)
  shell.__nessieStackCommit?.(2)
  await new Promise((resolve) => setTimeout(resolve, NATIVE_STACK_COMMIT_TIMEOUT_MS + 60))
  assert.equal(first, 0)
  assert.equal(second, 1)
}))

test('the page says where it stands and whether an edge swipe may leave', () => withShell((posted) => {
  publishNativeStackState({ layerKey: 'projects:1:project', swipeBack: true })
  assert.deepEqual(posted, [{ type: 'nessie:stack-state', layerKey: 'projects:1:project', swipeBack: true }])
}))

test('a phone or iPad shell that draws the stack and shares the page\'s API takes the hand-over', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true, writable: true, value: { location: { origin: 'https://app.example' } },
  })
  try {
    const shell = { chatPreview: 2 as const, chatApiOrigin: 'https://app.example', formFactor: 'phone' }
    assert.equal(supportsNativeStack({ ...shell, nativeStack: 1 }), true)
    assert.equal(supportsNativeStack(shell), false, 'an older installed shell keeps the page\'s own motion')
    assert.equal(supportsNativeStack({ ...shell, nativeStack: 1, formFactor: 'large-phone-landscape' }), false)
    assert.equal(supportsNativeStack({ ...shell, nativeStack: 1, formFactor: 'tablet' }), false)
    assert.equal(nativeStackForm({ ...shell, nativeStack: 1 }), 'phone')
    assert.equal(nativeStackForm({ ...shell, nativeStack: 1, formFactor: 'ipad' }), 'pad',
      'an iPad draws the list column itself and keeps the stack for the detail')
    assert.equal(nativeStackForm({ ...shell, formFactor: 'ipad' }), null, 'an older iPad build keeps the page\'s columns')
    assert.equal(supportsNativeStack({ ...shell, nativeStack: 1, chatApiOrigin: 'https://other.example' }), false)
    assert.equal(supportsNativeStack(null), false)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('regular iOS builds hand over only Clients routes on the signed-in API audience', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { location: { origin: 'https://app.example' } },
  })
  try {
    const shell = { app: 'nessie', platform: 'ios', chatApiOrigin: 'https://app.example', formFactor: 'phone',
      nativeClients: ['dashboard', 'inbox', 'accounts', 'connect', 'crmSettings', 'settings', 'calendarPlan', 'mail', 'connectedMail'] }
    const landscape = { ...shell, formFactor: 'large-phone-landscape' }
    const landscapePreview = { ...landscape, chatPreview: 2 as const }
    assert.deepEqual(nativeClientsSections(shell), new Set(shell.nativeClients))
    assert.equal(supportsNativeChat(shell), false)
    const mail = '/channels/inbox/mail/gmail/10000000-0000-4000-8000-000000000001'
    const routes = ['/comms', '/comms/dashboard', '/comms/conversations/case', '/calendar', '/mail',
      '/comms/crm-settings', '/comms/sales-lifecycle', '/comms/saved-replies', '/comms/translation-settings',
      '/comms/email-tracking', '/comms/accounts', '/comms/accounts/endpoint', '/comms/accounts/connect',
      '/channels/inbox/all', mail, mail + '/threads/provider-thread', mail + '/compose', '/channels/inbox/mail/compose']
    for (const route of routes) {
      const inStack = isClientsStackRoute(route, nativeClientsSections(shell))
      assert.equal(nativeStackForm(shell, inStack), 'phone', route)
      assert.equal(nativeStackForm({ ...shell, formFactor: 'ipad' }, inStack), 'pad', route)
      assert.equal(nativeStackForm(landscape, inStack), 'phone-split', route)
      assert.equal(nativeStackForm(landscapePreview, inStack), 'phone-split', route)
    }
    for (const route of ['/channels', '/channels/inbox', '/channels/inbox/threads', '/channels/inbox/unread',
      '/channels/inbox/mail/gmail/gmail-1', '/threads', '/admin', '/admin/agents', '/finance', '/projects']) {
      const inStack = isClientsStackRoute(route, nativeClientsSections(shell))
      assert.equal(nativeStackForm(shell, inStack), null, route)
      assert.equal(nativeStackForm(landscapePreview, inStack), null, route)
    }
    assert.equal(isClientsStackRoute('/comms/sales-lifecycle', new Set(['dashboard'])), false)
    assert.equal(isClientsStackRoute(mail, new Set(['mail'])), false)
    for (const change of [{ chatApiOrigin: 'https://other.example' }, { nativeClients: [] },
      { platform: 'android' }, { app: 'family' }, { formFactor: 'tablet' }]) {
      assert.deepEqual(nativeClientsSections({ ...shell, ...change }), new Set())
      assert.equal(nativeStackForm({ ...shell, ...change }, true), null)
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
