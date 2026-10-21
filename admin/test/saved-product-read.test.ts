import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AgentMenuRecordSchema } from '@nessie/schemas'
import { agentKeys } from '../src/facades/agents/keys'
import { useSavedProductRead } from '../src/hooks/useSavedProductRead'

const key = agentKeys.menu('visible')
const schema = AgentMenuRecordSchema.array()
const agent = { id: '11111111-1111-4111-8111-111111111111', name: 'Saved agent', role: 'Assistant', channelIds: [] }

test('saved menu metadata survives pending/transient reads, resolves live and disappears on refusal', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  client.setQueryData(key, [agent])
  const root = createRoot(dom.window.document.getElementById('root')!)
  let source: { data: unknown; error: unknown } = { data: undefined, error: null }
  const Menu = () => {
    const data = useSavedProductRead(key, schema, source, agentKeys.all)
    return h('div', null, data?.map((row) => row.name).join(', ') ?? '')
  }
  const draw = () => {
    client.getQueryCache().build(client, { queryKey: agentKeys.all }).setState({
      data: source.data, error: source.error instanceof Error ? source.error : null,
    })
    root.render(h(QueryClientProvider, { client }, h(Menu)))
  }
  try {
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, 'Saved agent')
    source = { data: undefined, error: Object.assign(new Error('Unavailable'), { status: 503 }) }
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, 'Saved agent')
    source = { data: [{ ...agent, name: 'Live agent', owner: { displayName: 'Forbidden profile' } }], error: null }
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, 'Live agent')
    assert(!JSON.stringify(client.getQueryData(key)).includes('Forbidden profile'))
    source = { ...source, error: Object.assign(new Error('Refused'), { status: 403 }) }
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, '')
    assert.equal(client.getQueryData(key), undefined)
    source = { data: [{ ...agent, name: 'Captured before refusal' }], error: null }
    client.getQueryCache().build(client, { queryKey: agentKeys.all }).setState({ data: source.data, error: null })
    const RefusedBeforePassiveEffect = () => {
      useSavedProductRead(key, schema, source, agentKeys.all)
      useLayoutEffect(() => {
        client.getQueryCache().find({ queryKey: agentKeys.all, exact: true })!.setState({
          data: undefined, error: Object.assign(new Error('Refused'), { status: 403 }), status: 'error',
        })
        client.removeQueries({ queryKey: key, exact: true })
      }, [])
      return null
    }
    await act(async () => root.render(h(QueryClientProvider, { client }, h(RefusedBeforePassiveEffect))))
    assert.equal(client.getQueryData(key), undefined, 'an old passive effect cannot revive a refused source')
  } finally {
    await act(async () => root.unmount())
    client.clear(); dom.window.close()
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
