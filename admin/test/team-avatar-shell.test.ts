import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { readDirectoryAvatar } from '../src/facades/team/avatar.js'

import { teamAvatarRead } from '../src/lib/team-avatar.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('directory images revalidate the original public URL without sending session credentials', () => {
  const source = readSource('../src/facades/team/avatar.ts')
  assert.match(source, /fetch\(url, \{ cache: 'no-cache', credentials: 'omit', signal \}\)/)
  assert.doesNotMatch(source, /authorization|searchParams/)
})

test('the selected team waits for its relay before resolving a directory fallback', () => {
  const source = readSource('../src/hooks/useTeamAvatarUrl.ts')
  assert.match(source, /!relayed.loading && !relayed.url/)
  assert.match(source, /return relayed.url \?\? directory/)
})

const DIRECTORY_IMAGE = 'https://uoa.test/teams/uoa-team/avatar?size=128'

test('the active team asks the relay for an upload before drawing the directory image', () => {
  // UOA's public URL serves a generated picture with a day-long cache, so a
  // browser that drew it once keeps it after an upload. Only an uploaded or
  // provider answer may replace it; a generated one keeps the picker's style.
  assert.deepEqual(
    teamAvatarRead({ directoryImageFirst: true, imageUrl: DIRECTORY_IMAGE }),
    { path: '/api/team/avatar', overrideOnly: true, useDirectoryImage: false },
  )
})

test('another team keeps the directory image without a relay read', () => {
  assert.deepEqual(
    teamAvatarRead({ directoryImageFirst: true, imageUrl: DIRECTORY_IMAGE, teamId: 'team-2' }),
    { path: null, overrideOnly: true, useDirectoryImage: true },
  )
})

test('an upload in this tab re-reads the relay and takes whatever it answers', () => {
  // A removal must show UOA's fallback at once, generated or not.
  assert.deepEqual(
    teamAvatarRead({ directoryImageFirst: true, imageUrl: DIRECTORY_IMAGE, revision: 2 }),
    { path: '/api/team/avatar?v=2', overrideOnly: false, useDirectoryImage: false },
  )
})

test('without a directory image the relay answer counts whatever its source', () => {
  assert.deepEqual(
    teamAvatarRead({ directoryImageFirst: true }),
    { path: '/api/team/avatar', overrideOnly: false, useDirectoryImage: false },
  )
  assert.deepEqual(
    teamAvatarRead({ imageUrl: DIRECTORY_IMAGE }),
    { path: '/api/team/avatar', overrideOnly: false, useDirectoryImage: false },
  )
})

test('the shell marks every selected identity and picker row as directory-first', () => {
  const menu = readSource('../src/layouts/admin-shell/TeamMenu.tsx')
  const switcher = readSource('../src/layouts/admin-shell/TeamSwitcher.tsx')

  assert.equal(
    switcher.match(/directoryImageFirst/g)?.length,
    3,
    'desktop and mobile-web selected identities must keep the directory image',
  )
  assert.equal(
    menu.match(/directoryImageFirst/g)?.length,
    1,
    'picker rows must use the same directory image as the selected identity',
  )
})

test('the shell can refresh an uploaded active avatar through the current-team relay', () => {
  // A positive revision makes TeamAvatar bypass the directory preference. The
  // active team must therefore omit teamId so that refresh uses
  // /api/team/avatar, the endpoint the settings panel already proves works.
  const switcher = readSource('../src/layouts/admin-shell/TeamSwitcher.tsx')
  assert.ok(
    !switcher.includes('teamId={active?'),
    'TeamSwitcher must not pass teamId for the active team',
  )
})

test('the team menu reserves the current-team relay for active upload refreshes', () => {
  const menu = readSource('../src/layouts/admin-shell/TeamMenu.tsx')
  assert.ok(
    menu.includes('{...(isActive ? {} : { teamId:'),
    'TeamMenu must omit teamId for the active row and keep it for the rest',
  )
})

test('a directory read revalidates stale cache entries without changing UOA version or sending credentials', async (t) => {
  const url = `${DIRECTORY_IMAGE}&v=provider-version`
  const signal = new AbortController().signal
  const originalReader = globalThis.FileReader
  globalThis.FileReader = class {
    result = 'data:image/png;base64,eWVsbG93'
    onload: (() => void) | null = null
    readAsDataURL() { this.onload?.() }
  } as unknown as typeof FileReader
  t.after(() => { globalThis.FileReader = originalReader })
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, options?: RequestInit) => {
    assert.equal(input, url)
    assert.deepEqual(options, { cache: 'no-cache', credentials: 'omit', signal })
    return new Response('yellow', { headers: { 'content-type': 'image/png' } })
  })
  assert.equal(await readDirectoryAvatar(url, signal), 'data:image/png;base64,eWVsbG93')
  assert.equal(fetch.mock.callCount(), 1)
})

test('a refused public image does not become cached image data', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('unavailable', { status: 503 }))
  await assert.rejects(readDirectoryAvatar(DIRECTORY_IMAGE, new AbortController().signal), /503/)
})
