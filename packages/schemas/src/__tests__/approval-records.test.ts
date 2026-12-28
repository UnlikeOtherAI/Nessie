import assert from 'node:assert/strict'
import test from 'node:test'

import {
  APPROVAL_ACTION_VALUES,
  APPROVAL_ACTIONS,
  APPROVAL_EFFECT_ACTIONS,
  ApprovalActionSchema,
  ApprovalGateMetadataSchema,
  approvalDisplayAction,
  EFFECT_FREE_APPROVAL_ACTIONS,
  FINANCE_PROPOSAL_APPROVAL_ACTIONS,
  INLINE_APPROVAL_ACTIONS,
} from '../approval-records.js'

// The approval `action` was once free text spelled out per construction site,
// with a silent default in the effect dispatcher swallowing anything
// misspelled. The vocabulary is now closed, and these pin the rules the
// dispatch relies on.

test('every action has exactly one approval completion contract', () => {
  const partition = [...APPROVAL_EFFECT_ACTIONS, ...EFFECT_FREE_APPROVAL_ACTIONS,
    ...INLINE_APPROVAL_ACTIONS, ...FINANCE_PROPOSAL_APPROVAL_ACTIONS]
  assert.deepEqual(
    new Set(partition),
    new Set(APPROVAL_ACTION_VALUES),
    'an action outside these sets would have no registered completion path',
  )
  assert.equal(
    partition.length,
    new Set(partition).size,
    'an action must have one completion path',
  )
})

test('an approval card accepts a known action and refuses an invented one', () => {
  const base = {
    action: APPROVAL_ACTIONS.knowledgePagePublish,
    approvalId: 'approval-1',
    status: 'pending' as const,
  }
  assert.ok(ApprovalGateMetadataSchema.safeParse(base).success)

  // The card is what the effect dispatch and the admin render from, so the
  // typo that used to die silently in `default: return {}` must not parse
  // here either.
  const typo = ApprovalGateMetadataSchema.safeParse({
    ...base,
    action: 'knowledge.page.publsh',
  })
  assert.equal(typo.success, false)
})

test('reviewed document effects have a distinct stored action and keep the published card vocabulary', () => {
  const effect = ApprovalActionSchema.parse('knowledge.page.publish.v2')
  assert.notEqual(effect, APPROVAL_ACTIONS.knowledgePagePublish)
  assert.equal(approvalDisplayAction(effect), APPROVAL_ACTIONS.knowledgePagePublish)
  assert.equal(approvalDisplayAction(APPROVAL_ACTIONS.knowledgePagePublish), APPROVAL_ACTIONS.knowledgePagePublish)
})

test('no two names map to the same action string', () => {
  const values = Object.values(APPROVAL_ACTIONS)
  assert.equal(new Set(values).size, values.length)
})
