import assert from 'node:assert/strict'
import test from 'node:test'
import { isOpenMentionChannel, mergeMentionCandidates, resolveMessageMentions } from '@nessie/runtime'

// These are structural presentation checks. Real source, parent, transaction,
// recipient and rollback assertions live in notification-intents-isolation.
const members = [{ userId: 'member', displayName: 'Jana Nováková' },
  { userId: 'owner', displayName: 'Owner One' }]

test('a literal multi-word mention resolves its stable recipient', () => {
  assert.deepEqual(resolveMessageMentions('@Jana Nováková prosím zkontroluj', { members }).userIds, ['member'])
})
test('ordinary content has no mention recipients', () => {
  assert.deepEqual(resolveMessageMentions('prosím zkontroluj', { members }).userIds, [])
})
test('a mentioned name must end at a token boundary', () => {
  assert.deepEqual(resolveMessageMentions('@Owner Ones', { members }).userIds, [])
})
test('repeated literal names collapse to a stable recipient', () => {
  assert.deepEqual(resolveMessageMentions('@Owner One, @Owner One', { members }).userIds, ['owner'])
})
test('broadcast tokens retain their structural precedence', () => {
  assert.equal(resolveMessageMentions('@here @channel @everyone', { members }).broadcast, 'everyone')
})
test('only an ordinary public channel extends its candidate audience', () => {
  const channel = { organizationId: 'organization', visibility: 'public', type: 'standard' }
  assert.equal(isOpenMentionChannel(channel), true)
  for (const restricted of [{ ...channel, type: 'dm' }, { ...channel, visibility: 'private' },
    { ...channel, visibility: 'protected' }, { ...channel, systemChannelType: 'personal_assistant' }]) {
    assert.equal(isOpenMentionChannel(restricted), false)
  }
})
test('candidate merging deduplicates identity, without granting membership', () => {
  assert.deepEqual(mergeMentionCandidates(members, [{ userId: 'member', displayName: 'Fresh live name' }]),
    [{ userId: 'member', displayName: 'Fresh live name' }, members[1]])
})
