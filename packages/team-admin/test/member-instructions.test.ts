import assert from 'node:assert/strict'
import test from 'node:test'

import { buildMemberInstructionsLayer, MEMBER_GUIDANCE_START, personalAssistantInstructionsFor } from '../src/index.js'
import {
  FAMILY_ASSISTANT_CHILD_ADDENDUM,
  FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM,
  SUPERVISION_AGE_UNKNOWN,
  SUPERVISION_GUIDANCE_END,
  SUPERVISION_GUIDANCE_START,
  SUPERVISION_NO_GUIDANCE,
  SUPERVISION_OPENING,
  SUPERVISION_RULES,
} from '../src/recruits/family/assistant-instructions.js'

/**
 * What an agent is told about the person it works for
 * (docs/standards/member-agent-rules.md → "In the agent's instructions"): the
 * supervision layer as written, in its file's order, with the age band and
 * the guidance copied byte for byte; for anyone else, only the admins'
 * guidance, marked as theirs.
 */

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

test('a supervised member gets the supervision layer in order, with their age and the guidance once', () => {
  const guidance = ['Dávej nápovědy, ne odpovědi.', "Don't discuss diets or weight. Tell him to ask us."]
  const layer = buildMemberInstructionsLayer({ supervised: true, ageBand: '8-9', guidance })
  assert.ok(layer)
  const order = [SUPERVISION_OPENING, 'This person is 8 to 9 years old.', SUPERVISION_GUIDANCE_START,
    guidance[0]!, guidance[1]!, SUPERVISION_GUIDANCE_END, SUPERVISION_RULES].map((part) => layer.indexOf(part))
  assert.ok(order.every((index) => index >= 0), `every part is present: ${order.join(',')}`)
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  for (const line of guidance) assert.equal(count(layer, line), 1)
  assert.ok(!layer.includes('{age}'))
})

test('a supervised member with no age and no guidance gets the fixed texts for both', () => {
  const layer = buildMemberInstructionsLayer({ supervised: true, ageBand: null, guidance: [] })
  assert.ok(layer?.includes(SUPERVISION_AGE_UNKNOWN))
  assert.ok(layer?.includes(SUPERVISION_NO_GUIDANCE))
  assert.ok(!layer?.includes(SUPERVISION_GUIDANCE_START))
})

test('anyone else gets only the admins\' guidance, marked as theirs, or nothing', () => {
  assert.equal(buildMemberInstructionsLayer({ supervised: false, ageBand: null, guidance: [] }), null)
  const layer = buildMemberInstructionsLayer({ supervised: false, ageBand: null, guidance: ['Answer in Czech.'] })
  assert.ok(layer?.includes(MEMBER_GUIDANCE_START))
  assert.equal(count(layer ?? '', 'Answer in Czech.'), 1)
  assert.ok(!layer?.includes(SUPERVISION_OPENING))
})

test('a family assistant whose owner is supervised takes the child addendum', () => {
  assert.equal(personalAssistantInstructionsFor('family')?.addendum, FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM)
  assert.equal(personalAssistantInstructionsFor('family', { supervised: true })?.addendum, FAMILY_ASSISTANT_CHILD_ADDENDUM)
  assert.equal(personalAssistantInstructionsFor('work', { supervised: true }), null)
})
