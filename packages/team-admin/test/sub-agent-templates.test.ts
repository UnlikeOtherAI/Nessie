import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { SUB_AGENT_TEMPLATE_KEYS } from '@nessie/schemas'

import { toolPolicyKeepingCategories } from '../src/category-tool-policy.js'
import { lowestChoosableTier } from '../src/sub-agent-templates/add.js'
import { findSubAgentTemplate, SUB_AGENT_TEMPLATES } from '../src/sub-agent-templates/registry.js'

/**
 * The ready-made sub-agents (docs/standards/specialist-teams.md → "Ready-made
 * sub-agents"): the registry is the wire's list, a template keeps the tools of
 * its job and grants nothing, and the level is the cheapest its hirer may choose.
 */

test('the registry holds exactly the wire keys, each complete', () => {
  assert.deepEqual(SUB_AGENT_TEMPLATES.map((template) => template.key), [...SUB_AGENT_TEMPLATE_KEYS])
  for (const template of SUB_AGENT_TEMPLATES) {
    assert.ok(template.name.trim() && template.role.trim() && template.instructions.trim()
      && template.personality.trim(), `${template.key} is complete`)
    // The relationship's purpose is what the coordinator reads; the writer caps it.
    assert.ok(template.purpose.trim().length > 0 && template.purpose.length <= 1000)
    assert.equal(findSubAgentTemplate(template.key), template)
  }
  assert.equal(findSubAgentTemplate('nobody'), null)
})

test('the researcher keeps web search and page reading and nothing outside its job', () => {
  const researcher = findSubAgentTemplate('researcher')!
  const policy = toolPolicyKeepingCategories(researcher.toolCategories)
  // Kept tools are simply not written: an ordinary builtin is on unless switched off.
  assert.equal(policy['web_search'], undefined)
  assert.equal(policy['web_fetch'], undefined)
  // A researcher hands nothing on and changes nothing.
  for (const id of ['spawn_subtask', 'agent_specialist_delegate', 'agent_specialist_hire', 'send_message']) {
    assert.equal(policy[id], false, `${id} is switched off`)
  }
  const explicit = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.requiresExplicitGrant).map((tool) => tool.id)
  assert.ok(explicit.length > 0)
  for (const id of explicit) assert.equal(policy[id], undefined, `${id} is left to a person's grant`)
  assert.ok(Object.values(policy).every((value) => value === false), 'a template only switches tools off')
})

test('the level is the lowest one open to the person adding it', async () => {
  const admin = async () => true
  const member = async () => false
  const ladder = [
    { access: 'everyone', tier: 'high' },
    { access: 'admins', tier: 'low' },
    { access: 'everyone', tier: 'medium' },
  ] as const
  assert.equal(await lowestChoosableTier(ladder, member), 'medium', 'an admins-only level is skipped for a member')
  assert.equal(await lowestChoosableTier(ladder, admin), 'low', 'and taken by an admin')
  assert.equal(await lowestChoosableTier([{ access: 'no_one', tier: 'low' }], admin), undefined)
  assert.equal(await lowestChoosableTier([], admin), undefined, 'a place with no level leaves the default')
  let asked = 0
  await lowestChoosableTier([{ access: 'everyone', tier: 'low' }], async () => { asked++; return true })
  assert.equal(asked, 0, 'standing is read only when a level is for admins')
})
