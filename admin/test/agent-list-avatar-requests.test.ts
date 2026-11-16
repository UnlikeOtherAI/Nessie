import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useResolvedAvatarUrl, type AvatarSources } from '../src/components/shared/UserAvatar'
import { clearBlobCache } from '../src/lib/blob-cache'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

test('two owner cells fetch one picture and never probe the other source', async t => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(new URL(input, 'https://api.example').pathname)
    return new Response('fixture image', { headers: { 'content-type': 'image/png' } })
  })
  t.mock.method(URL, 'createObjectURL', () => 'blob:fixture-picture')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const Picture = (sources: AvatarSources) => {
    const url = useResolvedAvatarUrl(sources, 'fixture-token')
    return h('output', null, url)
  }
  try {
    activateTeamContent({ apiOrigin: 'https://api.example', userId: 'reader', organizationId: 'org', teamId: 'team' })
    for (const avatarSource of ['attachment', 'uoa', 'none'] as const) {
      clearBlobCache(); requests.length = 0
      const sources = { avatarSource, avatarAttachmentId: 'attachment', userId: 'owner' }
      await act(async () => root.render(h(QueryClientProvider, { client },
        h(Picture, sources), h(Picture, sources))))
      assert.deepEqual(requests, avatarSource === 'attachment' ? ['/api/attachments/attachment']
        : avatarSource === 'uoa' ? ['/api/users/owner/avatar'] : [])
      await act(async () => root.render(null))
    }
  } finally {
    await act(async () => root.unmount())
    client.clear(); clearBlobCache(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
