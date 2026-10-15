import assert from 'node:assert/strict'
import test from 'node:test'
import { initializeLocalization } from '../src/i18n/i18n'
import type { ChannelRecord, MeResponse, PersonalAssistantPresenceParticipant, UserRecord } from '../src/lib/api-client'
import { upsertChannel } from '../src/facades/channels/channel-cache'
import { personOfDirectMessage, resolvePeopleDirectory, resolvePeopleWithConversations } from '../src/layouts/admin-shell/sidebar-dm-lists'
import { personalAssistantDisplayName } from '../src/components/features/channels/personal-assistant-presence'
import { buildPersonalAssistantMentionEntities } from '../src/components/features/channels/workspace/useChannelMentions'

await initializeLocalization()
const me = { auth: { providerType: 'uoa' }, user: { id: 'self', displayName: 'Current self' } } as MeResponse
const mirror = { id: 'peer', displayName: 'Stale mirror', avatarUrl: 'https://stale.test/photo',
  avatarAttachmentId: 'stale-photo' } as UserRecord
const channel = (patch: Partial<ChannelRecord> = {}) => ({ id: 'dm', type: 'dm', dmUserId: 'peer',
  label: 'Canonical room', lastMessageAt: '2026-10-15T00:00:00Z', unreadCount: 2,
  directMessageParticipants: [{ userId: 'peer', displayName: null, avatarAvailable: false }], ...patch }) as ChannelRecord

test('admitted canonical people override stale profiles and remain reachable without directory membership', () => {
  for (const displayName of ['Žofie Černá 🍵', '李明', null]) for (const users of [[mirror], []]) {
    const room = channel({ directMessageParticipants: [{ userId: 'peer', displayName, avatarAvailable: false }] })
    const people = resolvePeopleDirectory(me, users, [room])
    const peer = people.find((person) => person.id === 'peer')!
    assert.equal(peer.label, displayName ?? 'Unknown user')
    assert.equal(peer.displayName, displayName)
    assert.equal(peer.avatarAvailable, false)
    assert.equal(peer.avatarUrl ?? null, null)
    assert.equal(peer.avatarAttachmentId ?? null, null)
    assert.equal(peer.dmChannelId, 'dm')
    assert.equal(resolvePeopleWithConversations(people, [room])[1]?.id, 'peer')
    assert.equal(personOfDirectMessage(room)?.displayName, displayName, 'Starred quiet fallback shares canonical data')
    assert.equal(people[0]?.label, 'Current self')
  }
})

test('bound missing projections stay neutral while local omitted projections retain their behavior', () => {
  const room = channel({ directMessageParticipants: undefined })
  assert.equal(resolvePeopleDirectory(me, [mirror], [room])[1]?.label, 'Unknown user')
  assert.equal(resolvePeopleDirectory(me, [mirror], [room])[1]?.avatarAvailable, false)
  assert.equal(personOfDirectMessage(room, true)?.displayName, null)
  assert.equal(personOfDirectMessage(room, true)?.avatarAvailable, false)
  const local = { ...me, auth: { providerType: 'local-bootstrap' } } as MeResponse
  assert.equal(resolvePeopleDirectory(local, [mirror], [room])[1]?.label, mirror.displayName)
  assert.equal(resolvePeopleDirectory(local, [mirror], [room])[1]?.avatarUrl, mirror.avatarUrl)
  assert.equal(resolvePeopleDirectory(local, [], [room]).length, 1, 'Local directory admission is unchanged')
  assert.equal(personOfDirectMessage(channel({ directMessageParticipants: [] }))?.label, 'Unknown user')
  const staleGroup = channel({ id: 'group', isGroupDm: true, dmUserId: null,
    directMessageParticipants: [{ userId: 'peer', displayName: 'Old group label', avatarAvailable: true }] })
  const [, peer] = resolvePeopleDirectory(me, [mirror], [channel(), staleGroup])
  assert.equal(peer?.displayName, null)
  assert.equal(peer?.avatarAvailable, false)
})

test('generic mutation acknowledgements retain current canonical people but explicit new null/false replaces them', () => {
  const presences = [{ id: 'binding', agentId: 'agent', principalUserId: 'peer', isPersonalAssistant: true,
    displayName: null, mentionName: null }] as PersonalAssistantPresenceParticipant[]
  const current = channel({ personalAssistantPresences: presences,
    directMessageParticipants: [{ userId: 'peer', displayName: '李明', avatarAvailable: true }] })
  const ack = channel({ label: 'Stale stored label', directMessageParticipants: undefined })
  const held = upsertChannel([current], ack)[0]!
  assert.equal(held.label, current.label)
  assert.equal(held.directMessageParticipants, current.directMessageParticipants)
  assert.equal(held.personalAssistantPresences, presences)
  assert.equal(held.id, current.id)
  const next = channel({ label: 'Direct Message' })
  assert.equal(upsertChannel([held], next)[0]?.directMessageParticipants, next.directMessageParticipants)
})

test('nullable PA names keep structural mention addresses and own translated identity', () => {
  const presence = { id: 'binding', agentId: 'agent', principalUserId: 'peer', isPersonalAssistant: true,
    displayName: null, mentionName: null } as PersonalAssistantPresenceParticipant
  const [entity] = buildPersonalAssistantMentionEntities([presence], 'self', 'Personal Assistant')
  assert.equal(entity?.name, 'Personal Assistant')
  assert.equal(entity?.insertName, undefined)
  assert.equal(entity?.id, 'agent')
  assert.equal(entity?.principalUserId, 'peer')
  assert.equal(presence.id, 'binding')
  assert.equal(personalAssistantDisplayName({ ...presence, displayName: '李明的助手' }, 'peer', 'Asistente personal'),
    'Asistente personal')
  assert.equal(personalAssistantDisplayName({ ...presence, displayName: 'Žofie – PA' }, 'self', 'Personal Assistant'),
    'Žofie – PA')
})
