import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentSkillPolicyRecord } from '@nessie/schemas'

import {
  applySkillPatch, skillChoice, skillSelection, unavailableSkillKey, withPendingChoices,
} from '../src/facades/platform-skills/skill-choice.js'

/**
 * An agent's Skills tab is two switches per skill — may it use this, and does
 * every task start by reading it — over a policy that has a mode, per-skill
 * load modes and Nessie's defaults. These pin how the switches read and write.
 */

const on = { use: true, always: false }, always = { use: true, always: true }, off = { use: false, always: false }

test('a skill with no choice of its own reads as its default, or as the mode offers it', () => {
  assert.deepEqual(skillChoice('all_published', null), on)
  assert.deepEqual(skillChoice('selected_only', null), off)
  assert.deepEqual(skillChoice('selected_only', 'always'), always)
  assert.deepEqual(skillChoice('all_published', 'available', 'excluded'), off)
  assert.deepEqual(skillChoice('selected_only', null, 'always'), always)
})

test('switches that say what a skill inherits save no choice, so a default stays a default', () => {
  assert.equal(skillSelection('all_published', null, on), null)
  assert.equal(skillSelection('selected_only', null, off), null)
  assert.equal(skillSelection('all_published', 'always', always), null)
  // Switching use off clears the second switch with it; off is off, whatever it was.
  assert.equal(skillSelection('selected_only', null, { use: false, always: true }), null)
})

test('a switch moved away from what is inherited saves exactly that choice', () => {
  assert.equal(skillSelection('all_published', null, off), 'excluded')
  assert.equal(skillSelection('all_published', 'always', off), 'excluded')
  assert.equal(skillSelection('all_published', 'always', on), 'available')
  assert.equal(skillSelection('all_published', null, always), 'always')
  assert.equal(skillSelection('selected_only', null, on), 'available')
  assert.equal(skillSelection('selected_only', 'available', always), 'always')
})

const policy: AgentSkillPolicyRecord = {
  mode: 'selected_only', revision: 4, canEdit: true, supported: true, effective: [],
  selections: [{ skillId: 'a', loadMode: 'available' }, { skillId: 'b', loadMode: 'always' }],
  unavailableSelections: [{ slug: 'gone', loadMode: 'always' }, { slug: 'kept', loadMode: 'available' }],
}

test('a patch replaces, adds and clears choices, drops a named missing skill, and keeps mode and revision', () => {
  assert.deepEqual(applySkillPatch(policy, { a: null, b: 'available', c: 'always', [unavailableSkillKey('gone')]: null }), {
    mode: 'selected_only', revision: 4,
    selections: [{ skillId: 'b', loadMode: 'available' }, { skillId: 'c', loadMode: 'always' }],
    unavailableSelections: [{ slug: 'kept', loadMode: 'available' }],
  })
})

test('presses still being saved read as already made', () => {
  assert.equal(withPendingChoices(policy, {}), policy)
  const pending = withPendingChoices(policy, { a: 'excluded' })
  assert.deepEqual(pending.selections, [{ skillId: 'b', loadMode: 'always' }, { skillId: 'a', loadMode: 'excluded' }])
  assert.equal(pending.canEdit, true)
})
