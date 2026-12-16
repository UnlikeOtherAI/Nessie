import assert from 'node:assert/strict'
import test from 'node:test'

import { EFFECTFUL_TOOL_CATEGORY_IDS, TOOL_CATEGORIES, TOOL_CATEGORY_IDS } from '@nessie/schemas'

import { SYSTEM_TOOL_DEFINITIONS } from '../src/index.js'
import { CODING_SESSION_GRANT_DEFINITIONS } from '../src/coding-session-grant-definitions.js'
import { DEV_THREAD_TOOLS } from '../src/builtin-dev-thread-tools.js'

/**
 * The admin used to guess a tool's category from its id prefix and sweep the
 * remainder into one bucket, which had grown to hold 75 of 116 builtins. These
 * are the properties that keep that from happening again: every tool declares
 * a category, every declared category is real, and no single category is
 * allowed to become the new dumping ground.
 */

test('every builtin declares a category, and it is one the vocabulary names', () => {
  const valid = new Set<string>(TOOL_CATEGORY_IDS)
  const undeclared = SYSTEM_TOOL_DEFINITIONS.filter((tool) => !tool.category).map((t) => t.id)
  const unknown = SYSTEM_TOOL_DEFINITIONS
    .filter((tool) => tool.category && !valid.has(tool.category))
    .map((tool) => `${tool.id}:${tool.category}`)

  assert.deepEqual(undeclared, [], 'a builtin with no category has nowhere to render')
  assert.deepEqual(unknown, [], 'a category the vocabulary does not name renders as "Other"')
})

test('every system tool name is accepted by OpenAI-compatible function calling', () => {
  // The provider validates every offered function before a run can start. A
  // malformed name therefore breaks an entire agent, even when it never calls
  // that particular tool. Keep this beside the catalogue invariants so new
  // builtins cannot reintroduce a provider-invalid identifier.
  const invalid = SYSTEM_TOOL_DEFINITIONS
    .map(({ id }) => id)
    .filter((id) => !/^[A-Za-z0-9_-]{1,64}$/.test(id))

  assert.deepEqual(invalid, [])
})

test('no category is a dumping ground', () => {
  const counts = new Map<string, number>()
  for (const tool of SYSTEM_TOOL_DEFINITIONS) {
    counts.set(tool.category, (counts.get(tool.category) ?? 0) + 1)
  }

  // A quarter of the catalogue in one section is the shape of the bucket this
  // replaced. Crossing it means the category has stopped describing anything
  // and needs splitting — not that this number needs raising.
  const ceiling = Math.ceil(SYSTEM_TOOL_DEFINITIONS.length / 4)
  const oversized = [...counts.entries()]
    .filter(([, count]) => count > ceiling)
    .map(([id, count]) => `${id}:${count}`)

  assert.deepEqual(oversized, [], `no category may exceed ${ceiling} of the catalogue`)
})

test('every category in the vocabulary is actually used', () => {
  const used = new Set(SYSTEM_TOOL_DEFINITIONS.map((tool) => tool.category))
  const unused = TOOL_CATEGORIES.filter((category) => !used.has(category.id)).map((c) => c.id)

  // A category nobody is in renders as nothing, so it is dead vocabulary that
  // the next author will guess at.
  assert.deepEqual(unused, [])
})

test('coding-session permissions have one group and retain explicit effectful admission', () => {
  const category = SYSTEM_TOOL_DEFINITIONS.filter((tool) => tool.category === 'coding-sessions')
  const grantIds = new Set(CODING_SESSION_GRANT_DEFINITIONS.map((tool) => tool.id))
  const controls = ['dev_pause', 'dev_resume']
  assert.deepEqual(category.map((tool) => tool.id).sort(),
    [...grantIds, ...DEV_THREAD_TOOLS.map((tool) => tool.id), ...controls, 'dev_t3_readiness'].sort())
  const readiness = category.find(tool => tool.id === 'dev_t3_readiness')
  assert.equal(readiness?.safe, true)
  assert.equal(readiness?.requiresExplicitGrant, undefined)
  assert.ok(EFFECTFUL_TOOL_CATEGORY_IDS.has('coding-sessions'))
  for (const grant of category.filter((tool) => grantIds.has(tool.id))) {
    assert.equal(grant.requiresExplicitGrant, true, grant.id)
    assert.equal(grant.requiresPersonalAssistantGrant, true, grant.id)
  }
  for (const control of controls) {
    assert.equal(category.find((tool) => tool.id === control)?.requiresExplicitGrant, true, control)
  }
  assert.equal(SYSTEM_TOOL_DEFINITIONS.find((tool) => tool.id === 'retained_import_issuers_list')?.category, 'executors')
})

test('categories carry a label and a one-line description', () => {
  const incomplete = TOOL_CATEGORIES.filter(
    (category) => !category.label.trim() || !category.description.trim(),
  ).map((category) => category.id)

  assert.deepEqual(incomplete, [])
})
