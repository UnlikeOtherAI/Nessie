import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ApiClientError } from '@nessie/client-core'
import { CHAT_MESSAGE_MAX_CHARS, parseAgentId, parseUserId } from '@nessie/schemas'
import {
  addressedMentions,
  agentPanelContent,
  emptyComposerDraft,
  replyBroadcastChecked,
  reviveComposerDraft,
  settleComposerSendAttempt,
} from '../src/components/features/channels/composer-draft'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const attemptDraft = {
  attachments: [{
    attachmentId: 'upload-1',
    clientId: 'local-1',
    filename: 'notes.txt',
    pct: 100,
    sizeBytes: 24,
    status: 'done' as const,
  }],
  sendAttempt: {
    agentMentions: [],
    clientMessageId: 'message-key-1',
    extras: {},
    creditBudgetIntent: { limitCredits: '8.50' },
  },
  text: 'original text',
}

test('an agent panel keeps explicit tags and never substitutes a personal assistant for its recipient', () => {
  const ada = { type: 'agent', agentId: parseAgentId('10000000-0000-4000-8000-000000000001') } as const
  const bo = { type: 'agent', agentId: parseAgentId('10000000-0000-4000-8000-000000000002') } as const
  const assistant = { ...ada, principalUserId: parseUserId('20000000-0000-4000-8000-000000000001') }
  assert.deepEqual(addressedMentions([bo, ada], ada.agentId), [bo, ada])
  assert.deepEqual(addressedMentions([bo, assistant], ada.agentId), [ada, bo, assistant])
  assert.deepEqual(addressedMentions([], ada.agentId), [ada])
  assert.deepEqual(addressedMentions([bo]), [bo])
})

test('an agent label cannot move picked tags, fill an empty post or overflow a valid message', () => {
  assert.equal(agentPanelContent('Ahoj!', 'Ada'), '@Ada Ahoj!')
  assert.equal(agentPanelContent('Ahoj @Bo!', 'Ada'), 'Ahoj @Bo!')
  assert.equal(agentPanelContent('', 'Ada'), '')
  const full = '🦊'.repeat(CHAT_MESSAGE_MAX_CHARS / 2)
  assert.equal(agentPanelContent(full, 'Ada'), full)
})

test('a reply restores its own audience and shows the exact destination of a locked retry', () => {
  const draft = { ...emptyComposerDraft, text: 'Status update', alsoSendToChannel: true }
  assert.equal(replyBroadcastChecked(reviveComposerDraft(draft)!), true)
  assert.equal(replyBroadcastChecked(reviveComposerDraft({ ...draft, alsoSendToChannel: 'true' })!), false)
  for (const choice of [true, false, undefined]) {
    const restored = reviveComposerDraft({
      ...draft, alsoSendToChannel: !choice,
      sendAttempt: { ...attemptDraft.sendAttempt, extras: { rootMessageId: 'root', alsoSendToChannel: choice } },
    })
    assert.equal(replyBroadcastChecked(restored!), choice === true)
  }
  assert.equal(replyBroadcastChecked(emptyComposerDraft), false)
})

test('an uncertain offline or server result preserves the exact attempt for replay', () => {
  const editedWhileWaiting = { ...attemptDraft, text: 'typed while the request was settling' }
  for (const error of [
    new TypeError('offline'),
    new ApiClientError('server unavailable', 'INTERNAL_ERROR', 500),
  ]) {
    const settled = settleComposerSendAttempt(attemptDraft, 'message-key-1', error)
    assert.equal(settled, attemptDraft)
    assert.equal(settled.sendAttempt?.clientMessageId, 'message-key-1')
    assert.equal(settled.attachments[0]?.attachmentId, 'upload-1')
  }
  const settledConcurrent = settleComposerSendAttempt(
    editedWhileWaiting,
    'message-key-1',
    new TypeError('offline'),
  )
  assert.equal(settledConcurrent.text, 'typed while the request was settling')
  assert.equal(settledConcurrent.attachments[0]?.attachmentId, 'upload-1')
  assert.equal(settledConcurrent.sendAttempt?.clientMessageId, 'message-key-1')
})

test('a definitive HTTP refusal unlocks the edited draft without dropping uploads', () => {
  const concurrentlyEdited = { ...attemptDraft, text: 'corrected text' }
  const settled = settleComposerSendAttempt(
    concurrentlyEdited,
    'message-key-1',
    new ApiClientError('forbidden', 'FORBIDDEN', 403),
  )

  assert.equal(settled.text, 'corrected text')
  assert.equal(settled.attachments[0]?.attachmentId, 'upload-1')
  assert.equal('sendAttempt' in settled, false)

  const refusedRetry = settleComposerSendAttempt(
    attemptDraft,
    'message-key-1',
    new ApiClientError('credit exhausted', 'CREDITS_EXHAUSTED', 403),
    true,
  )
  assert.equal(refusedRetry.sendAttempt?.clientMessageId, 'message-key-1')
  assert.equal(refusedRetry.attachments[0]?.attachmentId, 'upload-1')
})

test('stored unresolved attempts restore only text and finished attachment metadata', () => {
  const restored = reviveComposerDraft(attemptDraft)
  assert.deepEqual(restored, attemptDraft)
  assert.equal('File' in (restored?.attachments[0] ?? {}), false)
  assert.equal(reviveComposerDraft(emptyComposerDraft), null)

  const invalidCap = reviveComposerDraft({
    ...attemptDraft,
    sendAttempt: {
      ...attemptDraft.sendAttempt,
      creditBudgetIntent: { limitCredits: '1e2' },
    },
  })
  assert.equal(invalidCap?.sendAttempt?.clientMessageId, 'message-key-1')
  assert.equal(invalidCap?.sendAttempt?.creditBudgetIntentInvalid, true)
  const invalidCapAfterReload = reviveComposerDraft(invalidCap)
  assert.equal(invalidCapAfterReload?.sendAttempt?.clientMessageId, 'message-key-1')
  assert.equal(invalidCapAfterReload?.sendAttempt?.creditBudgetIntentInvalid, true)
})

test('a Set goal choice remains attached to the exact uncertain send after reload', () => {
  const selected = { ...attemptDraft, sendAttempt: { ...attemptDraft.sendAttempt, explicitGoalIntent: true as const } }
  const restored = reviveComposerDraft(selected)
  assert.equal(restored?.sendAttempt?.explicitGoalIntent, true)
  assert.equal(settleComposerSendAttempt(restored!, 'message-key-1', new TypeError('offline'))
    .sendAttempt?.explicitGoalIntent, true)
  assert.equal(reviveComposerDraft({ ...selected, sendAttempt: {
    ...selected.sendAttempt, explicitGoalIntent: 'true',
  } })?.sendAttempt?.explicitGoalIntent, undefined)
})

test('the composer keeps its draft until acknowledgement and locks every edit path for retry', () => {
  const hook = readSource('../src/components/features/channels/useChannelComposer.ts')
  const composer = readSource('../src/components/features/channels/ChannelComposer.tsx')
  const channelDrop = readSource('../src/components/features/channels/workspace/useChannelMessageSurface.ts')
  const replyDrop = readSource('../src/components/features/channels/thread-panel/ThreadReplyPanel.tsx')

  assert.match(hook, /await draft\.flush\(\)[\s\S]*?sendMessage\.mutateAsync/)
  assert.match(hook, /currentDraft\.sendAttempt/)
  assert.match(hook, /clientMessageId: sendAttempt\.clientMessageId/)
  assert.match(hook, /creditBudgetIntent: sendAttempt\.creditBudgetIntent/)
  assert.match(hook, /currentDraft\.sendAttempt\?\.creditBudgetIntentInvalid/)
  assert.match(hook, /if \(sendAttemptLockedRef\.current\)/)
  assert.doesNotMatch(hook, /setMessage\(''\)/)
  assert.match(composer, /inert=\{composerLocked/)
  assert.match(composer, /hasUnresolvedAttempt \? 'composer\.retrySend'/)
  assert.match(channelDrop, /composer\.isSendPending \|\| composer\.hasUnresolvedAttempt/)
  assert.match(replyDrop, /isSendPending \|\| hasUnresolvedAttempt/)
})


test('an offline package edit keeps its original page and explicit shared-output intent after reload', () => {
  const wireframeContext = { pageId: '11111111-1111-4111-8111-111111111111',
    path: 'content/pages/home.yaml', shareEdits: true as const }
  const draft = { ...attemptDraft, sendAttempt: { ...attemptDraft.sendAttempt, extras: { wireframeContext } } }
  const restored = reviveComposerDraft(JSON.parse(JSON.stringify(draft)))
  assert.deepEqual(restored?.sendAttempt?.extras.wireframeContext, wireframeContext)
  const retry = settleComposerSendAttempt(restored!, 'message-key-1', new TypeError('offline'))
  assert.deepEqual(retry.sendAttempt?.extras.wireframeContext, wireframeContext)
})


test('a partial direct send restores only pending recipient keys and the original channel mention set', () => {
  const userId = '11111111-1111-4111-8111-111111111111'
  const draft = { ...attemptDraft, sendAttempt: { ...attemptDraft.sendAttempt,
    extras: { channelMentionUserIds: [] }, directCopies: [{ userId, clientMessageId: 'private-key' }],
    sourcePosted: true } }
  const restored = reviveComposerDraft(JSON.parse(JSON.stringify(draft)))
  assert.deepEqual(restored, draft)
  assert.deepEqual(settleComposerSendAttempt(restored!, 'message-key-1', new TypeError('offline')), draft)
})
