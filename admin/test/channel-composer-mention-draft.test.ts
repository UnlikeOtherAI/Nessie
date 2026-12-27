import assert from 'node:assert/strict'
import test from 'node:test'
import { reviveChannelConversationDraft } from '../src/components/features/channels/channel-conversation-draft'
import { reviveComposerDraft } from '../src/components/features/channels/composer-draft'
import { draftText, reviveDraftMentions } from '../src/components/features/channels/composer-mention-draft'

const id = '50000000-0000-4000-8000-000000000001'
const principalUserId = '50000000-0000-4000-8000-000000000002'
const tag = { type: 'agent', id, principalUserId, text: '@Sam', start: 3, end: 7 }
const text = '🦊 @Sam\n@Zoë'
const person = { type: 'user', id: principalUserId, text: '@Zoë', start: 8, end: 12 }

test('a stored reply or first message restores picked identities, including the assistant owner', () => {
  const ranges = [tag, person]
  const editor = { getText: () => text, getMentionRanges: () => ranges }
  const stored = JSON.parse(JSON.stringify(draftText(text, editor)))
  assert.deepEqual(reviveComposerDraft(stored)?.mentionRanges, ranges)
  assert.deepEqual(reviveChannelConversationDraft(stored)?.mentionRanges, ranges)
  assert.equal(reviveComposerDraft({ text })?.mentionRanges, undefined, 'legacy drafts stay plain')
})

test('shortening drops a cut tag and a trimmed submit adjusts the stored positions', () => {
  const editor = { getText: () => '  ' + text, getMentionRanges: () => [
    { ...tag, start: 5, end: 9 }, { ...person, start: 10, end: 14 },
  ] }
  assert.deepEqual(draftText(text.slice(0, -1), editor).mentionRanges, [tag])
  assert.deepEqual(draftText(text, editor).mentionRanges, [tag, person])
  assert.equal(draftText('other text', editor).mentionRanges, undefined)
})

test('malformed, moved and overlapping tags cannot replace saved text or point at a different person', () => {
  assert.deepEqual(reviveDraftMentions(text, [
    { ...tag, start: -1 }, { ...tag, id: 'bad' }, { ...tag, text: '@Tom' }, tag, { ...tag, id: principalUserId },
    { ...person, principalUserId }, { ...person, end: 99 }, null,
  ]), { mentionRanges: [tag] })
})
