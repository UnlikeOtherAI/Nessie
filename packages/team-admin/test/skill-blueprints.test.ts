import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { SkillContentSchema, SkillSlugSchema } from '@nessie/schemas'

import { isKnownSkillToolId, isReservedSkillSlug, listSkillBlueprints } from '../src/skill-blueprints.js'

/**
 * A curated skill is code, so a blueprint naming a renamed tool fails here
 * rather than in an organisation's directory (the risk table in
 * docs/plans/2026-09-29-prepared-runs/delivery.md).
 */
test('every blueprint is a valid skill whose tool ids exist in this build', () => {
  for (const blueprint of listSkillBlueprints()) {
    assert.equal(SkillSlugSchema.safeParse(blueprint.slug).success, true, blueprint.slug)
    assert.equal(isReservedSkillSlug(blueprint.slug), true)
    const content = SkillContentSchema.safeParse({
      name: blueprint.name, description: blueprint.description, instructions: blueprint.instructions,
      toolIds: blueprint.toolIds, rules: blueprint.rules,
    })
    assert.equal(content.success, true, `${blueprint.slug}: ${JSON.stringify(content.success ? null : content.error.issues)}`)
    for (const toolId of blueprint.toolIds) assert.ok(isKnownSkillToolId(toolId), `${blueprint.slug} names ${toolId}`)
  }
  assert.equal(new Set(listSkillBlueprints().map((blueprint) => blueprint.slug)).size, listSkillBlueprints().length)
})

test('a skill may ask for any builtin or a whole category, and nothing else', () => {
  const builtin = BUILTIN_TOOL_DEFINITIONS[0]!
  assert.equal(isKnownSkillToolId(builtin.id), true)
  assert.equal(isKnownSkillToolId(`group:${builtin.category}`), true)
  assert.equal(isKnownSkillToolId('group:no-such-category'), false)
  assert.equal(isKnownSkillToolId('no_such_tool'), false)
  assert.equal(isReservedSkillSlug('release-notes'), false)
})
