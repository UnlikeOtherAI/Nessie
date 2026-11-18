import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  FIRST_RUN_MAX_STEPS, FIRST_RUN_SETTING_KEY, FirstRunProgressSchema, parseFirstRunProgress,
} from '../person-first-run.js'

describe('a person\'s first run', () => {
  it('is a personal setting of its own', () => {
    assert.equal(FIRST_RUN_SETTING_KEY, 'person.firstRun')
  })

  it('keeps each step as done or later, under a short lower-case name', () => {
    const progress = { steps: { welcome: 'done', email: 'later', 'add-family': 'done' } }
    assert.deepEqual(parseFirstRunProgress(progress), progress)
    for (const value of [
      { steps: { welcome: 'finished' } }, { steps: { 'Welcome': 'done' } }, { steps: { '1st': 'done' } },
      { steps: { [`a${'b'.repeat(32)}`]: 'done' } }, { steps: {}, note: 'x' }, ['welcome'], 'done',
    ]) {
      assert.equal(FirstRunProgressSchema.safeParse(value).success, false, JSON.stringify(value))
    }
  })

  it('reads nothing passed for no row or a row that does not parse', () => {
    for (const stored of [null, undefined, 3, { steps: { welcome: 'nope' } }]) {
      assert.deepEqual(parseFirstRunProgress(stored), { steps: {} })
    }
  })

  it('stays small', () => {
    const steps = Object.fromEntries(Array.from({ length: FIRST_RUN_MAX_STEPS + 1 }, (_, index) =>
      [`step-${index}`, 'done']))
    assert.equal(FirstRunProgressSchema.safeParse({ steps }).success, false)
  })
})
