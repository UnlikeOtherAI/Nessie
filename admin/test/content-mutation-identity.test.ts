import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { useApiMutation } from '../src/facades/shared/api-hooks'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { useMutation } from '../src/providers/useContentMutation'

test('content mutations retain their identity, generation fence and refresh timing', async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example', pretendToBeVisual: true })
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const api = createApiClient({ baseUrl: 'https://api.example', token: null })
  let latest: ReturnType<typeof useMutation<number, Error, number>> | undefined
  let runBackground: (() => Promise<number>) | undefined
  let runWaiting: (() => Promise<number>) | undefined
  let writes = 0
  const Harness = ({ tick }: { tick: number }) => {
    latest = useMutation<number, Error, number>({ mutationFn: async (value) => { writes += 1; return value + 1 } })
    const options = { mutationFn: async () => tick, invalidate: [['example']] }
    runBackground = useApiMutation(options).mutateAsync
    runWaiting = useApiMutation({ ...options, waitForInvalidation: true }).mutateAsync
    return h('p', null, tick)
  }
  const draw = (tick: number) => root.render(h(QueryClientProvider, { client },
    h(ApiClientProvider, { client: api }, h(Harness, { tick }))))
  try {
    activateTeamContent({ apiOrigin: 'https://api.example', userId: 'person', organizationId: 'org', teamId: 'team' })
    await act(async () => draw(1))
    const first = latest!
    await act(async () => draw(2))
    assert.equal(latest!.mutate, first.mutate)
    assert.equal(latest!.mutateAsync, first.mutateAsync)
    await act(async () => { assert.equal(await first.mutateAsync(3), 4) })
    assert.equal(latest!.mutate, first.mutate)
    assert.equal(latest!.mutateAsync, first.mutateAsync)
    await act(async () => retireTeamContent())
    first.mutate(7)
    assert.throws(() => first.mutateAsync(7), { name: 'AbortError' })
    assert.equal(writes, 1)
    await act(async () => activateTeamContent({
      apiOrigin: 'https://api.example', userId: 'person', organizationId: 'org', teamId: 'team',
    }))
    assert.notEqual(latest!.mutateAsync, first.mutateAsync)
    assert.throws(() => first.mutateAsync(7), { name: 'AbortError' }, 'a retired context never revives')
    await act(async () => { assert.equal(await latest!.mutateAsync(8), 9) })
    assert.equal(writes, 2, 'the replacement admitted context uses its own live mutation')

    const refresh = Promise.withResolvers<void>()
    const called = Promise.withResolvers<void>()
    const invalidate = t.mock.method(client, 'invalidateQueries', () => {
      called.resolve()
      return refresh.promise
    })
    const observed: string[] = []
    await act(async () => {
      const background = runBackground!().then(() => { observed.push('background') })
      const waiting = runWaiting!().then(() => { observed.push('waiting') })
      try {
        await called.promise
        assert.equal(await Promise.race([background.then(() => 'saved'),
          new Promise((resolve) => setImmediate(resolve, 'pending'))]), 'saved')
        assert.deepEqual(observed, ['background'])
        assert.equal(invalidate.mock.callCount(), 2)
      } finally {
        refresh.resolve()
        await Promise.all([background, waiting])
      }
    })
    assert.deepEqual(observed, ['background', 'waiting'])
  } finally {
    await act(async () => root.unmount())
    client.clear(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('useApiMutation with waitForInvalidation settles when invalidation rejects or stalls', async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example', pretendToBeVisual: true })
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const api = createApiClient({ baseUrl: 'https://api.example', token: null })
  let runBounded: (() => Promise<string>) | undefined
  const Harness = () => {
    runBounded = useApiMutation<string, void>({
      invalidate: [['rejected'], ['stalled']],
      invalidationTimeoutMs: 25,
      mutationFn: async () => 'deleted',
      waitForInvalidation: true,
    }).mutateAsync
    return h('p', null, 'ready')
  }
  try {
    activateTeamContent({ apiOrigin: 'https://api.example', userId: 'person', organizationId: 'org', teamId: 'team' })
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(ApiClientProvider, { client: api }, h(Harness)))))
    t.mock.method(client, 'invalidateQueries', (filters?: { queryKey?: readonly unknown[] }) => {
      if (filters?.queryKey?.[0] === 'rejected') return Promise.reject(new Error('404 Not Found'))
      return new Promise<void>(() => {})
    })
    let result: string | undefined
    await act(async () => {
      result = await runBounded!()
    })
    assert.equal(result, 'deleted')
  } finally {
    await act(async () => root.unmount())
    client.clear(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
