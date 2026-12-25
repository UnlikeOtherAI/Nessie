import assert from 'node:assert/strict'
import test from 'node:test'

import { MeResponseSchema } from '@nessie/schemas'

import { familySectionVisible, familyViewer, FAMILY_SECTIONS } from '../src/navigation/family-sections'
import { supervisionKeys } from '../src/facades/supervision/keys'

/**
 * The admin's side of a supervised member (docs/standards/member-supervision.md):
 * `/me` says whether the signed-in person is supervised, an older answer reads
 * as not supervised, and the family shell hides the parents' sections from a
 * supervised member.
 */

const ID = '00000000-0000-4000-8000-000000000001'
const me = (context: Record<string, unknown>, roleIds = ['member']) => ({
  user: { id: ID, email: 'child@example.test', displayName: 'Child', roleIds, superAdmin: false },
  context: { organizationId: ID, projectId: ID, teamId: ID, channelId: null, bootstrapMode: false, ...context },
})

test('the family shell reads supervision from /me', () => {
  assert.equal(familyViewer(me({ supervised: true }) as never).supervised, true)
  assert.equal(familyViewer(me({ supervised: false }) as never).supervised, false)
  assert.equal(familyViewer(me({}) as never).supervised, false)
  assert.equal(familyViewer(null).supervised, false)
})

test('a supervised member does not see Safe or Parents, whatever their role says', () => {
  const viewer = familyViewer(me({ supervised: true }) as never)
  const visible = FAMILY_SECTIONS.filter((entry) => familySectionVisible(entry, viewer)).map((entry) => entry.id)
  assert.equal(visible.includes('safe'), false)
  assert.equal(visible.includes('parents'), false)
  assert.ok(visible.includes('chat'))
})

test('an answer from before the field existed parses as not supervised', () => {
  const parsed = MeResponseSchema.parse({
    ...me({}),
    session: { sessionId: 'session-1', issuedAt: '2026-11-01T00:00:00.000Z' },
    auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  })
  assert.equal(parsed.context.supervised, false)
})

test('every supervision key names the team it was read in', () => {
  for (const key of [
    supervisionKeys.member('team', 'user'), supervisionKeys.conversations('team', 'user'),
    supervisionKeys.messages('team', 'user', 'thread'), supervisionKeys.memories('team', 'user'),
    supervisionKeys.files('team', 'user', 'thread', 'message'), supervisionKeys.channel('team', 'channel'),
  ]) {
    assert.equal(key[0], supervisionKeys.all[0])
    assert.equal(key[1], 'team')
  }
})
