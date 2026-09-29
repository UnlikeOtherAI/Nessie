import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  EFFECTFUL_BUILTIN_TOOL_IDS,
  SOCIAL_COMMENT_HIDE_TOOL_ID,
  SOCIAL_COMMENT_REPLY_TOOL_ID,
  SOCIAL_COMMENTS_LIST_TOOL_ID,
  SOCIAL_TOOL_IDS,
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS,
} from '../src/index.js'

/**
 * The public-comment family (docs/plans/2026-09-28-comms/event-triggers.md
 * §8): three tools in their own category, every one a shared agent's only, a
 * reply and a hide gated by the comment gate, and no delete.
 */

const definitionOf = (id: string) => BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === id)

test('the social family is three tools of its own category, shared agents\' only, with no delete', () => {
  assert.deepEqual([...SOCIAL_TOOL_IDS], [
    SOCIAL_COMMENTS_LIST_TOOL_ID, SOCIAL_COMMENT_REPLY_TOOL_ID, SOCIAL_COMMENT_HIDE_TOOL_ID,
  ])
  assert.deepEqual(BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === 'social').map((tool) => tool.id),
    [...SOCIAL_TOOL_IDS])
  for (const id of SOCIAL_TOOL_IDS) assert.equal(definitionOf(id)?.sharedAgentOnly, true, id)
  assert.equal(BUILTIN_TOOL_DEFINITIONS.some((tool) => tool.category === 'social' && /delete|remove/.test(tool.id)), false)
})

test('listing only reads; a reply and a hide are approval-gated effects', () => {
  assert.equal(definitionOf(SOCIAL_COMMENTS_LIST_TOOL_ID)?.safe, true)
  for (const id of [SOCIAL_COMMENT_REPLY_TOOL_ID, SOCIAL_COMMENT_HIDE_TOOL_ID]) {
    assert.equal(definitionOf(id)?.safe, false, id)
    assert.equal(definitionOf(id)?.requiresApproval, true, id)
    assert.ok(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(id), `${id}: the comment gate decides whether a person approves`)
    assert.ok(EFFECTFUL_BUILTIN_TOOL_IDS.has(id), `${id}: claimed before it is dispatched, so a resumed run never repeats it`)
  }
  assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(SOCIAL_COMMENTS_LIST_TOOL_ID), false)
})
