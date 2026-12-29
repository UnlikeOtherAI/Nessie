import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentConversationRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createInstance } from 'i18next'
import { JSDOM } from 'jsdom'
import { act, createElement as h, type KeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { useConversationTitleEdit } from '../src/components/features/channels/useConversationTitleEdit'
import { titleInputHandlers } from '../src/components/shared/page-header-title-input'
import { threadKeys } from '../src/facades/threads/keys'
import channels from '../src/i18n/locales/en-GB/channels.json'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

type Write = { path: string; title: string; succeed: () => void; fail: () => void }
const record = (id: string, title: string) => ({ id, title, agentId: 'agent' }) as AgentConversationRecord

const mount = async (t: test.TestContext) => {
  const dom = new JSDOM('<!doctype html><body><div></div></body>', { url: 'http://localhost/' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({
    document: dom.window.document, window: dom.window, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  activateTeamContent({ apiOrigin: 'http://localhost', organizationId: 'org', teamId: 'team', userId: 'user' })
  const root = createRoot(dom.window.document.querySelector('div')!)
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  t.after(() => {
    act(() => { root.unmount() })
    client.clear()
    retireTeamContent()
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  const writes: Write[] = []
  const api = {
    patch: (path: string, { title }: { title: string }) => new Promise((resolve, reject) => {
      writes.push({
        path, title,
        succeed: () => resolve(record(path.split('/').at(-1)!, title)),
        fail: () => reject(new Error('offline')),
      })
    }),
  } as unknown as ApiClient
  const i18n = createInstance()
  await i18n.init({ lng: 'en-GB', resources: { 'en-GB': { channels } } })
  let editor: ReturnType<typeof useConversationTitleEdit>
  const Probe = ({ id }: { id: string }) => {
    editor = useConversationTitleEdit(record(id, 'Original'))
    return null
  }
  const open = (id: string) => act(async () => {
    root.render(h(QueryClientProvider, { client },
      h(ApiClientProvider, { client: api }, h(I18nextProvider, { i18n }, h(Probe, { id })))))
  })
  await open('one')
  const field = () => {
    assert.ok(editor.editing)
    return editor.editing
  }
  const start = () => act(async () => { editor.start() })
  await start()
  return {
    client, field, open, start, writes,
    change: (value: string) => act(async () => { field().onChange(value) }),
    closed: () => editor.editing === null,
    commit: () => act(async () => { field().onCommit!() }),
    leave: () => act(async () => { editor.cancel() }),
  }
}

test('Enter and blur share a save and its success cannot close a newer draft', async (t) => {
  const chat = await mount(t)
  await chat.change('  First  ')
  await chat.commit()
  await chat.commit()
  await chat.change('Still typing')
  await act(async () => { chat.writes[0]!.succeed() })
  assert.deepEqual(chat.writes.map(({ title }) => title), ['First'])
  assert.equal(chat.field().value, 'Still typing')
  await chat.leave()
  assert.equal(chat.closed(), true)
  assert.equal(chat.writes.length, 1)
})

test('a second save can restore the original name and runs after the first', async (t) => {
  const chat = await mount(t)
  await chat.change('First')
  await chat.commit()
  await chat.change('Original')
  await chat.commit()
  assert.equal(chat.writes.length, 1)
  await act(async () => { chat.writes[0]!.succeed() })
  assert.equal(chat.field().value, 'Original')
  assert.deepEqual(chat.writes.map(({ title }) => title), ['First', 'Original'])
  await act(async () => { chat.writes[1]!.succeed() })
  assert.equal(chat.closed(), true)
  assert.equal(chat.client.getQueryData<AgentConversationRecord>(threadKeys.conversation('one'))?.title, 'Original')
})

test('a previous chat cannot block a rename or put an error on it, and a failed save can retry', async (t) => {
  const chat = await mount(t)
  await chat.change('First')
  await chat.commit()
  await chat.leave()
  await chat.open('two')
  await chat.start()
  await chat.change('Second')
  await chat.commit()
  assert.deepEqual(chat.writes.map(({ path }) => path), ['/api/v1/agents/threads/one', '/api/v1/agents/threads/two'])
  await act(async () => { chat.writes[0]!.fail() })
  assert.equal(chat.field().error, null)
  await act(async () => { chat.writes[1]!.fail() })
  assert.equal(chat.field().value, 'Second')
  assert.equal(chat.field().error, channels.child.rename.offline)
  await chat.commit()
  await act(async () => { chat.writes[2]!.succeed() })
  assert.equal(chat.closed(), true)
})

test('accepting or cancelling a composition candidate does not finish a rename', async (t) => {
  const chat = await mount(t)
  await chat.change('計画')
  for (const key of ['Enter', 'Escape']) {
    for (const isComposing of [true, false]) {
      const event = {
        key, keyCode: isComposing ? 0 : 229, nativeEvent: { isComposing },
        preventDefault: () => assert.fail('the input method owns this key'),
      } as unknown as KeyboardEvent<HTMLInputElement>
      titleInputHandlers(chat.field()).onKeyDown(event)
    }
  }
  assert.equal(chat.field().value, '計画')
  assert.equal(chat.writes.length, 0)
})
