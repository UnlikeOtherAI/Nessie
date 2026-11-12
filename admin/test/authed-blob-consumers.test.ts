import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthedAttachmentImage } from '../src/components/shared/AuthedAttachmentImage'
import { useAuthedObjectUrlStateFromPath } from '../src/hooks/useAuthedFile'
import { BLOB_CACHE_CAPACITY, blobCacheKey, clearBlobCache, peekBlobUrl,
  releaseBlobUrl, storeBlobUrl } from '../src/lib/blob-cache'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { deferred, foundationsDom, settle } from './support/admin-foundations-dom'

const path = '/api/attachments/11111111-1111-4111-8111-111111111111'
const identity = { apiOrigin: 'https://app.example', userId: 'one', organizationId: 'org', teamId: 'team' }

test('inline attachments and previews share a pending read and retain their own references', async t => {
  void createRoot
  const view = foundationsDom()
  const read = deferred<Response>()
  const requests: RequestInit[] = []
  const revoked: string[] = []
  let objects = 0
  t.mock.method(globalThis, 'fetch', (_path: unknown, init: RequestInit) => { requests.push(init); return read.promise })
  t.mock.method(URL, 'createObjectURL', () => `blob:shared-${++objects}`)
  t.mock.method(URL, 'revokeObjectURL', (url: string) => revoked.push(url))
  let preview: ReturnType<typeof useAuthedObjectUrlStateFromPath> | undefined
  const Preview = ({ token }: { token: string }) => {
    preview = useAuthedObjectUrlStateFromPath(path, token)
    return h('output', null, preview.url)
  }
  const draw = (token: string, inline = true) => act(async () => view.root.render(
    h(AuthSessionContext.Provider, { value: { token } as AuthSessionContextValue },
      inline ? h(AuthedAttachmentImage, { src: path, alt: 'Attached picture' }) : null, h(Preview, { token })),
  ))
  try {
    clearBlobCache(); activateTeamContent(identity)
    await draw('first')
    await draw('rotated')
    assert.equal(requests.length, 1, 'token rotation and two consumers join one pending read')
    await act(async () => { read.resolve(new Response('image')); await settle() })
    assert.equal(preview?.loading, false)
    const src = view.dom.window.document.querySelector('img')?.getAttribute('src')
    assert.equal(src, preview?.url)
    assert.ok(src?.startsWith('blob:shared-'))
    await draw('rotated', false)
    for (let i = 0; i < BLOB_CACHE_CAPACITY; i += 1) {
      const key = blobCacheKey(`/other/${i}`)
      storeBlobUrl(key, `blob:other-${i}`); releaseBlobUrl(key)
    }
    assert.equal(peekBlobUrl(blobCacheKey(path)), src, 'the preview still holds the shared URL')
    assert.ok(!revoked.includes(src!))
    await act(async () => view.root.render(null))
    const newest = blobCacheKey('/another')
    storeBlobUrl(newest, 'blob:another'); releaseBlobUrl(newest)
    assert.equal(peekBlobUrl(blobCacheKey(path)), null, 'the last consumer releases the eviction hold')
  } finally { await view.close(); clearBlobCache(); retireTeamContent() }
})

for (const status of [404, 410, 500]) {
  test(`inline images keep their distinct missing/failure presentation (${status})`, async t => {
    const view = foundationsDom()
    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }))
    try {
      clearBlobCache(); activateTeamContent(identity)
      await act(async () => {
        view.root.render(h(AuthedAttachmentImage, { src: path, alt: 'Attached picture' })); await settle()
      })
      const text = view.dom.window.document.querySelector('[data-testid="attachment-image-missing"]')?.textContent
      assert.ok(text)
      if (status === 500) assert.match(text, /Attached picture/)
      else assert.match(text, /Image removed/)
    } finally { await view.close(); clearBlobCache(); retireTeamContent() }
  })
}
