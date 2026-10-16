import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { teamAvatarRead } from '../src/lib/team-avatar.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('the public UOA directory URL is never given a cache-buster', () => {
  // UOA parses this route's query with `.strict()` (UnlikeOtherAuthenticator
  // API/src/routes/avatar/public-team.ts), so a parameter it does not define
  // makes the request throw and IdentityTile's onError drops the tile to
  // initials. A per-tab revision would mean nothing to another browser anyway:
  // a version belongs in the URL UOA's own directory hands out, which is
  // passed through as it is, and the active team reads the relay first.
  const source = readSource('../src/hooks/useTeamAvatarUrl.ts')
  assert.ok(
    source.includes('? imageUrl ?? relayed : relayed ?? imageUrl ?? null'),
    'the public directory URL must be passed through unchanged',
  )
  assert.ok(
    !/v=\$\{revision\}`\s*$/m.test(source.split('const path =')[0] ?? ''),
    'no cache-buster helper may be applied to the public directory URL',
  )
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
