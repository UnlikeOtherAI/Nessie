import assert from 'node:assert/strict'
import test from 'node:test'
import { channelDisplayTitle } from '../src/lib/channel-display-title'

const translated = { directMessage: 'Messaggio diretto', groupConversation: 'Conversazione di gruppo' }

test('only structurally marked defaults are translated; custom and legacy titles are preserved', () => {
  assert.equal(channelDisplayTitle({ defaultTitleKind: 'direct_message', label: 'Direct Message' }, translated),
    'Messaggio diretto')
  assert.equal(channelDisplayTitle({ defaultTitleKind: 'group_conversation', label: 'Group conversation' }, translated),
    'Conversazione di gruppo')
  assert.equal(channelDisplayTitle({ defaultTitleKind: null, label: 'Direct Message' }, translated), 'Direct Message')
  assert.equal(channelDisplayTitle({ label: 'A title chosen by the team' }, translated), 'A title chosen by the team')
})
