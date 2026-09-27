import assert from 'node:assert/strict'
import test from 'node:test'

import { CUSTOM_SCHEDULE_WORDS, describeRepeatingSchedule } from '../src/lib/schedule-words.js'

// A repeating schedule is said in words wherever it is listed; the timing
// expression is an Advanced detail of the editor, never the description.

test('the editor’s presets read as the words their buttons say', () => {
  assert.equal(describeRepeatingSchedule('0 * * * *'), 'Every hour, on the hour')
  assert.equal(describeRepeatingSchedule('0 9 * * *'), 'Every day at 09:00')
  assert.equal(describeRepeatingSchedule('0 9 * * 1-5'), 'Weekdays at 09:00')
  assert.equal(describeRepeatingSchedule('0 9 * * 1'), 'Every Monday at 09:00')
  assert.equal(describeRepeatingSchedule('0 9 1 * *'), 'On the 1st of every month at 09:00')
})

test('steps, lists and weekends', () => {
  assert.equal(describeRepeatingSchedule('*/15 * * * *'), 'Every 15 minutes')
  assert.equal(describeRepeatingSchedule('* * * * *'), 'Every minute')
  assert.equal(describeRepeatingSchedule('30 * * * *'), 'Every hour at 30 minutes past')
  assert.equal(describeRepeatingSchedule('0 */6 * * *'), 'Every 6 hours')
  assert.equal(describeRepeatingSchedule('15 */2 * * *'), 'Every 2 hours, at 15 minutes past')
  assert.equal(describeRepeatingSchedule('45 17 * * 1,3,5'), 'Every Monday, Wednesday and Friday at 17:45')
  assert.equal(describeRepeatingSchedule('0 10 * * 0,6'), 'Weekends at 10:00')
  assert.equal(describeRepeatingSchedule('0 8 * * 7'), 'Every Sunday at 08:00')
  assert.equal(describeRepeatingSchedule('0 9 22 * *'), 'On the 22nd of every month at 09:00')
  assert.equal(describeRepeatingSchedule('0 9 11 * *'), 'On the 11th of every month at 09:00')
})

test('the time zone follows the words', () => {
  assert.equal(describeRepeatingSchedule('0 9 * * 1-5', 'Europe/London'), 'Weekdays at 09:00 (Europe/London)')
  assert.equal(describeRepeatingSchedule('0 9 * * 1-5', '  '), 'Weekdays at 09:00')
})

test('a shape the words do not cover never prints the expression', () => {
  for (const expression of ['0 9 * 1 *', '0 9 1 * 1', '5-10 9 * * *', '0 9', '@daily', '0 25 * * *', '']) {
    assert.equal(describeRepeatingSchedule(expression), CUSTOM_SCHEDULE_WORDS, expression)
  }
})
