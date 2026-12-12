import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { resolveAvatarSource, uoaAvatarPath } from '../src/components/shared/UserAvatar.js'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('the UnlikeOtherAI picture outranks a local upload and the provider picture', () => {
  assert.equal(
    resolveAvatarSource(
      { avatarUrl: 'https://google.test/picture.png' },
      { customUrl: 'blob:local-upload', uoaUrl: 'blob:uoa-relay' },
    ),
    'blob:uoa-relay',
  )
})

test('a local upload is used only where UnlikeOtherAI has nothing', () => {
  // The relay 404s for an unlinked user and for a deployment with no UOA at
  // all, which is exactly where the local upload still belongs.
  assert.equal(
    resolveAvatarSource(
      { avatarUrl: 'https://google.test/picture.png' },
      { customUrl: 'blob:local-upload', uoaUrl: null },
    ),
    'blob:local-upload',
  )
})

test('the provider picture is the last image source, then initials', () => {
  assert.equal(
    resolveAvatarSource(
      { avatarUrl: 'https://google.test/picture.png' },
      { customUrl: null, uoaUrl: null },
    ),
    'https://google.test/picture.png',
  )
  assert.equal(resolveAvatarSource({}, { customUrl: null, uoaUrl: null }), null)
})

test('a person named only by UOA subject resolves through the roster relay', () => {
  // A team roster row often has no local user row, so the user-id relay
  // cannot name them; the roster-scoped relay checks the subject against the
  // roster before relaying. A local user id still wins when both are known —
  // both endpoints serve the one picture UOA holds for that person.
  assert.equal(
    uoaAvatarPath({ uoaSub: 'usr_ada' }),
    '/api/v1/identity/team/members/usr_ada/avatar',
  )
  assert.equal(
    uoaAvatarPath({ userId: 'user-1', uoaSub: 'usr_ada' }),
    '/api/v1/identity/users/user-1/avatar',
  )
  assert.equal(uoaAvatarPath({}), null)
  // Subjects are opaque UOA strings, so the path segment is escaped.
  assert.equal(
    uoaAvatarPath({ uoaSub: 'usr/ada?x' }),
    '/api/v1/identity/team/members/usr%2Fada%3Fx/avatar',
  )
})

test('the team roster renders the shared avatar, not a second implementation', () => {
  const roster = readSource('../src/components/features/settings/MembersRosterPanel.tsx')

  assert.match(roster, /<UserAvatar/)
  // The subject-keyed relay answers for the working team's roster only, so a
  // row is named by its subject there; anywhere else its local id resolves it.
  assert.match(roster, /uoaSub=\{scope === 'team' \? member\.uoaSub : undefined\}/)
  assert.match(roster, /userId=\{member\.userId\}/)
})

test('Gravatar is gone from the avatar chain and from the API contract', () => {
  const avatar = readSource('../src/components/shared/UserAvatar.tsx')
  assert.equal(/gravatarUrl/.test(avatar), false)

  // Nothing in the admin may re-introduce it: it is derived from the email
  // address (UOA's data) and leaked a hash of every member's address to a third
  // party to render what initials already cover.
  const apiTypes = readSource('../../packages/client-core/src/api-types.ts')
  assert.equal(/gravatarUrl/.test(apiTypes), false)
})

test('a UOA session saves the picture through the relay, never as a local attachment', () => {
  // The rule lives in the one hook every surface that offers a picture calls.
  const hook = readSource('../src/facades/auth/avatar.ts')

  assert.match(hook, /const managedByUoa = me\?\.auth\.providerType === 'uoa'/)
  // The UOA branch relays the image and uploads no attachment.
  assert.match(hook, /if \(managedByUoa\) \{\s*await uploadUoaAvatar\.mutateAsync\(file\)\s*\} else \{/)
  assert.match(hook, /if \(managedByUoa\) removeUoaAvatar\.mutate\(undefined, \{ onError \}\)/)
  // The local path survives for deployments with no UOA.
  assert.match(hook, /const attachment = await uploadAttachment\(file, token\)/)
  assert.match(hook, /await updateAvatar\.mutateAsync\(attachment\.id\)/)

  // Settings › Profile and the family's Me page save only through that hook.
  for (const path of ['../src/components/features/settings/AvatarPanel.tsx', '../src/family/me/PictureCard.tsx']) {
    const surface = readSource(path)
    assert.match(surface, /useMyAvatar\(\)/, path)
    assert.equal(/uploadAttachment|useUpdateMyAvatar|useUploadMyUoaAvatar|avatar\/uoa/.test(surface), false, path)
  }
})
