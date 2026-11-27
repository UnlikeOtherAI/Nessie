import assert from 'node:assert/strict'
import test from 'node:test'
import { chatMentionIds, createChatMentionMatcher } from '../chat-mentions.js'

const user = (id: string, name: string) => ({ id, name, kind: 'user' as const })
const alex = user('alex', 'Alex Example')
const matej = user('matej', 'Matěj Machač')
const short = user('short', 'Alex')
const names = createChatMentionMatcher([short, alex, matej])

function stored(userIds: string[], editedAt?: string) {
  return chatMentionIds({ metadata: { mentions: { userIds } }, editedAt })
}

test('legacy mentions keep the typed case and diacritics and use the longest complete name', () => {
  const original = '“@MATĚJ Machač”'
  const decomposed = original.normalize('NFD')
  assert.deepEqual(names(original, 1, chatMentionIds()), { label: original.slice(1, -1), target: matej })
  assert.deepEqual(names(decomposed, 1, chatMentionIds()), { label: decomposed.slice(1, -1), target: matej })
  assert.equal(names('@Alex Example, hello', 0, chatMentionIds())?.target, alex)
  assert.equal(names('(@Alex)', 1, chatMentionIds())?.target, short)
})

test('a complete ambiguous name does not fall back to a shorter name', () => {
  const otherAlex = user('other', 'ALEX EXAMPLE')
  const ambiguous = createChatMentionMatcher([short, alex, otherAlex])
  assert.deepEqual(ambiguous('@Alex Example', 0, chatMentionIds()), { label: '@Alex Example', target: undefined })
  assert.equal(ambiguous('@Alex Example', 0, stored([otherAlex.id]))?.target, otherAlex)
  assert.equal(ambiguous('@Alex Example', 0, stored([alex.id, otherAlex.id]))?.target, undefined)
  assert.equal(ambiguous('@Alex Example', 0, stored([otherAlex.id], '2026-11-26T09:00:00Z'))?.target, undefined)
})

test('never redirect a stored recipient to a different current directory member', () => {
  assert.equal(names('@Alex Example', 0, stored(['former-alex']))?.target, undefined)
  const agent = { id: 'agent', kind: 'agent' as const, name: alex.name }
  const collision = createChatMentionMatcher([alex, agent])
  assert.equal(collision('@Alex Example', 0, chatMentionIds())?.target, undefined)
  assert.equal(collision('@Alex Example', 0, stored([alex.id]))?.target, alex)
  assert.equal(collision('@Alex Example', 0, chatMentionIds({
    metadata: { mentions: { agentIds: [agent.id] } },
  }))?.target, agent)
})

test('an identifier, email or URL containing an @ is not an inline mention', () => {
  for (const text of ['person@Alex.example', 'https://example.test/@Alex', 'x_@Alex',
    '@Alex@example.test', '@Alex.example', '@Alex_example', '@Matěj Machačová', '@unknown']) {
    assert.equal(names(text, text.indexOf('@'), chatMentionIds()), undefined, text)
  }
})
