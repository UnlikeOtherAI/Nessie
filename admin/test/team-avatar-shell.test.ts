import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { teamAvatarRead, teamDirectoryImageUrl } from '../src/lib/team-avatar.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('the public image version is shared across renders and changes with provider updates', () => {
  const original = 'https://uoa.test/teams/hugo/avatar?size=128&v=provider-old'
  const first = teamDirectoryImageUrl(original)!
  assert.equal(teamDirectoryImageUrl(original), first)
  const url = new URL(first)
  assert.equal(url.origin + url.pathname, 'https://uoa.test/teams/hugo/avatar')
  assert.equal(url.searchParams.get('size'), '128')
  assert.deepEqual([...url.searchParams.keys()].sort(), ['size', 'v'])
  assert.notEqual(url.searchParams.get('v'), 'provider-old')
  assert.ok(url.searchParams.get('v')!.length <= 64)
  assert.notEqual(teamDirectoryImageUrl(original.replace('provider-old', 'provider-new')), first)
  assert.notEqual(teamDirectoryImageUrl(original, 1), first)
})

test('other image routes retain their own query contract', () => {
  const custom = 'https://images.test/logo.png?signature=original'
  assert.equal(teamDirectoryImageUrl(custom), custom)
  assert.equal(teamDirectoryImageUrl(undefined), null)
})

const DIRECTORY_IMAGE = 'https://uoa.test/teams/uoa-team/avatar?size=128'

test('legacy images share one cache address per UTC day', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 7) })
  const first = teamDirectoryImageUrl(DIRECTORY_IMAGE)
  t.mock.timers.tick(86_399_999)
  assert.equal(teamDirectoryImageUrl(DIRECTORY_IMAGE), first)
  t.mock.timers.tick(1)
  assert.notEqual(teamDirectoryImageUrl(DIRECTORY_IMAGE), first)
})

test('the active team uses the same fresh public image as inactive rows', () => {
  assert.deepEqual(
    teamAvatarRead({ directoryImageFirst: true, imageUrl: DIRECTORY_IMAGE }),
    { path: null, overrideOnly: true, useDirectoryImage: true },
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
    { path: '/api/v1/identity/team/avatar?v=2', overrideOnly: false, useDirectoryImage: false },
  )
})

test('without a directory image the relay answer counts whatever its source', () => {
  assert.deepEqual(
    teamAvatarRead({ directoryImageFirst: true }),
    { path: '/api/v1/identity/team/avatar', overrideOnly: false, useDirectoryImage: false },
  )
  assert.deepEqual(
    teamAvatarRead({ imageUrl: DIRECTORY_IMAGE }),
    { path: '/api/v1/identity/team/avatar', overrideOnly: false, useDirectoryImage: false },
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
  // /api/v1/identity/team/avatar, the endpoint the settings panel already proves works.
  const switcher = readSource('../src/layouts/admin-shell/TeamSwitcher.tsx')
  assert.ok(
    !switcher.includes('teamId={active?'),
    'TeamSwitcher must not pass teamId for the active team',
  )
})

test('the team menu reserves the current-team relay for active upload refreshes', () => {
  const menu = readSource('../src/layouts/admin-shell/TeamMenu.tsx')
  assert.match(menu, /teamId: selected \? undefined : rowRelayTeamId\(team\)/)
  assert.match(menu, /<TeamAvatar \{\.\.\.avatar\}/, 'web rows use the shared image source')
  assert.match(menu, /id: row.id, source: avatar/, 'native rows use the same source')
})

test('team switches retain the provider-versioned image address', () => {
  const url = 'https://authentication.unlikeotherai.com/teams/hugo/avatar?size=128&v=old'
  const before = teamDirectoryImageUrl(url)
  const legacy = url.replace('&v=old', '')
  const legacyBefore = teamDirectoryImageUrl(legacy)
  activateTeamContent({ apiOrigin: 'https://nessie.test', userId: 'person', organizationId: 'org', teamId: 'other' })
  try {
    assert.equal(teamDirectoryImageUrl(url), before)
    assert.equal(teamDirectoryImageUrl(legacy), legacyBefore)
  } finally { retireTeamContent() }
})
