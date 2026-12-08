import assert from 'node:assert/strict'
import test from 'node:test'
import { readNotificationSummary } from './notification-summary.js'
import { createStreamRedactor } from './stream-redaction.js'

const twentyWords = 'The release candidate passed its first check and is waiting for the remaining five checks to finish before it merges.'
const longerReply = `${twentyWords} Deployment follows.`
const trailer = '\n<notification_summary>**Five checks remain** before merge.</notification_summary>'

test('only replies over twenty words retain the one-line model field', () => {
  assert.deepEqual(readNotificationSummary(twentyWords + trailer), { outputText: twentyWords })
  const taggedReply = `[Answer]\n${twentyWords}`
  assert.deepEqual(readNotificationSummary(taggedReply + trailer), { outputText: taggedReply })
  assert.deepEqual(readNotificationSummary(longerReply + trailer), {
    outputText: longerReply, notificationSummary: 'Five checks remain before merge.',
  })
  assert.deepEqual(readNotificationSummary(longerReply), { outputText: longerReply })
  assert.deepEqual(readNotificationSummary(trailer.trimStart()), { outputText: '' })
  assert.deepEqual(readNotificationSummary(`${longerReply}\n<notification_summary>incomplete`), { outputText: longerReply })
  assert.deepEqual(readNotificationSummary(`${longerReply}\n<notification_summary>two\nlines</notification_summary>`), {
    outputText: longerReply,
  })
})

test('every streaming split keeps the model field out of the conversation', () => {
  const reply = `${longerReply} `.repeat(5).trim()
  const output = reply + trailer
  for (let split = 0; split <= output.length; split++) {
    const stream = createStreamRedactor(true)
    assert.equal(stream.push(output.slice(0, split)) + stream.push(output.slice(split)) + stream.flush(), reply)
  }
  const fieldOnly = createStreamRedactor(true)
  assert.equal(fieldOnly.push(trailer.trimStart()) + fieldOnly.flush(), '')
})

test('redacts credentials before clipping the model field', () => {
  const credential = ['sk', 'proj', 'abcdefghijklmnopqrstuv'].join('-')
  const output = `${longerReply}\n<notification_summary>${'a'.repeat(134)} ${credential}</notification_summary>`
  const { notificationSummary } = readNotificationSummary(output)
  assert.equal(notificationSummary?.length, 140)
  assert.doesNotMatch(notificationSummary ?? '', /abcdefghijklmnopqrstuv/)
  assert.match(readNotificationSummary(output.replace('a'.repeat(134), 'Result')).notificationSummary ?? '', /•/u)
})
