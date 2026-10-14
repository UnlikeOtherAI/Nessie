import assert from 'node:assert/strict'
import test from 'node:test'
import type { User } from '@prisma/client'
import { UoaRosterRejectedError } from '@nessie/team-admin'
import type { SessionTokenClaims } from '../src/auth/session.js'
import { CurrentSelfProfileError, loadCurrentSelfProfile } from '../src/services/current-self-profile.js'

const identity = { subject: 'original-person', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 3 }
const user = { id: 'local-reference', uoaSub: identity.subject, email: 'old@example.test', displayName: 'Old Name',
  pronouns: 'old pronouns', avatarUrl: 'https://old.example.test/photo', avatarAttachmentId: null } as User
const claims = { providerType: 'uoa', uoaIdentity: identity } as SessionTokenClaims
const profile = { id: identity.subject, email: 'current@example.test', name: 'Current Name',
  pronouns_preset: null, pronouns_custom: null, pronouns_display: 'they/them', twofa_enabled: false,
  avatar_url: 'https://uoa.example.test/profile/me/avatar', avatar_image_url: 'https://uoa.example.test/profile/me/avatar',
  created_at: '2026-01-01T00:00:00Z' } as const

test('current self uses original proof and live fields, omitting every mirrored image', async () => {
  const result = await loadCurrentSelfProfile(user, claims, identity.organizationId, async (original) => {
    assert.deepEqual(original, identity)
    return profile
  })
  assert.deepEqual(result, { email: profile.email, displayName: profile.name, pronouns: profile.pronouns_display })
  assert.equal(user.displayName, 'Old Name')
  assert.equal(user.email, 'old@example.test')
})

test('canonical null name and pronouns remain absent, without mirror or email-derived fallback', async () => {
  const result = await loadCurrentSelfProfile(user, claims, identity.organizationId,
    async () => ({ ...profile, name: null, pronouns_display: null }))
  assert.deepEqual(result, { email: profile.email, displayName: null, pronouns: undefined })
})

test('missing, replaced or cross-org original proof fails before upstream disclosure', async () => {
  let calls = 0
  const read = async () => { calls += 1; return profile }
  for (const supplied of [undefined, { ...identity, subject: 'someone-else' },
    { ...identity, organizationId: 'another-org' }]) {
    await assert.rejects(loadCurrentSelfProfile(user, { ...claims, uoaIdentity: supplied },
      identity.organizationId, read), (error) => error instanceof CurrentSelfProfileError && error.statusCode === 403)
  }
  assert.equal(calls, 0)
})

test('refusal and outage never expose the stale profile; recovery is read afresh', async () => {
  for (const [failure, expected] of [[new UoaRosterRejectedError('secret-bearing refusal', 403), 403],
    [new Error('secret-bearing outage'), 503]] as const) {
    await assert.rejects(loadCurrentSelfProfile(user, claims, identity.organizationId,
      async () => { throw failure }), (error) => error instanceof CurrentSelfProfileError
        && error.statusCode === expected && !error.message.includes('secret-bearing'))
  }
  assert.equal((await loadCurrentSelfProfile(user, claims, identity.organizationId, async () => profile)).displayName,
    profile.name)
  await assert.rejects(loadCurrentSelfProfile(user, claims, identity.organizationId,
    async () => ({ ...profile, id: 'different-person' })), CurrentSelfProfileError)
})

test('local no-IdP profiles preserve their existing fields without upstream reads', async () => {
  const result = await loadCurrentSelfProfile({ ...user, uoaSub: null },
    { providerType: 'local-bootstrap' } as SessionTokenClaims, null,
    async () => { assert.fail('local profile must not read UOA') })
  assert.deepEqual(result, { email: user.email, displayName: user.displayName,
    pronouns: user.pronouns, avatarUrl: user.avatarUrl, avatarAttachmentId: undefined })
})
