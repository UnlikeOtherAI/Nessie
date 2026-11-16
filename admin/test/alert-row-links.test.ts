import assert from 'node:assert/strict'
import test from 'node:test'

import { describeAlert } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

// Every alert under the bell says what it is and opens what it is about
// (docs/standards/user-alerts.md → "What a row says and where it opens").
await initializeLocalization()

const VERSION_ID = '11111111-1111-4111-8111-111111111111'
const CHANNEL_ID = '22222222-2222-4222-8222-222222222222'
const THREAD_ID = '33333333-3333-4333-8333-333333333333'
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444'

const base: UserAlertRecord = {
  actorAgentId: null, actorDisplayName: null, actorUserId: null, boardSourceId: null, callId: null,
  channelId: null, channelLabel: null, createdAt: '2026-11-16T12:00:00.000Z',
  id: '55555555-5555-4555-8555-555555555555', kind: 'mention', knowledgePageId: null, messageId: null,
  metadata: null, projectId: null, readAt: null, rootMessageId: null, taskId: null, threadId: null,
  triggerId: null, workflowRunId: null,
}

type StoreReason = NonNullable<UserAlertRecord['agentStore']>['reason']
const store = (reason: StoreReason, fields: Partial<UserAlertRecord> = {}): UserAlertRecord => ({
  ...base, kind: 'agent_store', ...fields,
  agentStore: { listingName: 'Harbour Books helper', reason, slug: 'harbour-books-helper',
    versionId: VERSION_ID, versionNumber: 3 },
})

const say = (alert: UserAlertRecord, locale = 'en-US'): string =>
  describeAlert(alert, i18n.getFixedT(locale, 'inbox') as never, locale)

test('an Agent Store alert says what happened to which listing, never as a mention', () => {
  assert.equal(say(store('submitted', { actorDisplayName: 'Jiří Dvořák' })),
    'Jiří Dvořák sent Harbour Books helper for Agent Store review')
  assert.equal(say(store('submitted')), 'Harbour Books helper is waiting for review in the Agent Store')
  assert.equal(say(store('approved')), 'Harbour Books helper was approved for the Agent Store')
  assert.equal(say(store('changes_requested')), 'Nessie asked for changes to Harbour Books helper')
  assert.equal(say(store('rejected')), 'Harbour Books helper was not approved for the Agent Store')
  assert.equal(say(store('removed')), 'Nessie removed Harbour Books helper from the Agent Store')
  assert.equal(say({ ...base, kind: 'agent_store', agentStore: null }), 'Agent Store update')
  assert.equal(say(store('removed'), 'cs'), 'Nessie odebrala agenta Harbour Books helper z obchodu s agenty')
})

test('every Agent Store reason has its line in every locale', () => {
  const reasons: StoreReason[] = ['submitted', 'approved', 'changes_requested', 'rejected', 'removed']
  for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    for (const reason of reasons) {
      const line = say(store(reason), locale)
      assert.match(line, /Harbour Books helper/, `${locale} ${reason}`)
      assert.doesNotMatch(line, /alertRow|mentioned/, `${locale} ${reason}`)
    }
  }
})

test('a submission opens its review; a decision or a removal opens the listing to manage it', () => {
  assert.deepEqual(getAlertLink(store('submitted')), { to: `/admin/advanced/agent-store-review/${VERSION_ID}` })
  for (const reason of ['approved', 'changes_requested', 'rejected', 'removed'] as const) {
    assert.deepEqual(getAlertLink(store(reason)), { to: '/admin/agent-store/harbour-books-helper?tab=manage' })
  }
  assert.deepEqual(getAlertLink({ ...base, kind: 'agent_store', agentStore: null }), { to: '/admin/agent-store' })
})

test('an approval opens its card when the server names one, its room otherwise, and nothing without either', () => {
  const approval: UserAlertRecord = { ...base, kind: 'approval_requested' }
  const card = getAlertLink({ ...approval, channelId: CHANNEL_ID, threadId: THREAD_ID, messageId: MESSAGE_ID })
  assert.ok(card?.to.startsWith(`/channels/${CHANNEL_ID}/`), card?.to)
  assert.ok(card?.to.includes(THREAD_ID) && card.to.endsWith(`?messageId=${MESSAGE_ID}`), card?.to)
  assert.equal(getAlertLink({ ...approval, channelId: CHANNEL_ID })?.to, `/channels/${CHANNEL_ID}`)
  assert.equal(getAlertLink(approval), null)
})

test('an invitation has no destination: Accept is on the row', () => {
  assert.equal(getAlertLink({ ...base, kind: 'team_invitation', channelId: CHANNEL_ID }), null)
})
