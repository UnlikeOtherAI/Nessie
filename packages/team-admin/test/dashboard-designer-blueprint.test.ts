import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import {
  DASHBOARD_DESIGNER_BLUEPRINT,
  DASHBOARD_DESIGNER_SLUG,
  getGlobalAgentBlueprint,
  listGlobalAgentBlueprints,
} from '../src/global-agent-blueprints.js'

test('Dashboard Designer is a registered global specialist with the dashboard workflow', () => {
  assert.equal(getGlobalAgentBlueprint(DASHBOARD_DESIGNER_SLUG), DASHBOARD_DESIGNER_BLUEPRINT)
  assert.ok(listGlobalAgentBlueprints().includes(DASHBOARD_DESIGNER_BLUEPRINT))
  assert.deepEqual(DASHBOARD_DESIGNER_BLUEPRINT.identityToolIds, [])

  for (const toolId of [
    'dashboard_create',
    'dashboard_source_probe',
    'dashboard_widget_add',
    'dashboard_widget_update',
    'dashboard_widget_move',
    'dashboard_present',
    'dashboard_delta_apply',
    'dashboard_ticket_data',
    'web_search',
    'web_fetch',
    'http_fetch',
    'schedule_task',
    'list_scheduled_tasks',
    'cancel_scheduled_task',
  ]) {
    assert.equal(DASHBOARD_DESIGNER_BLUEPRINT.toolPolicy[toolId], true)
    assert.ok(BUILTIN_TOOL_DEFINITIONS.some((tool) => tool.id === toolId), toolId)
  }

  // The prompt names the row layout and the design check the tool results end with.
  const prompt = DASHBOARD_DESIGNER_BLUEPRINT.buildSystemPrompt({ organizationId: 'organization' })
  assert.match(prompt, /dashboard_widget_move\s+rows/)
  assert.match(prompt, /design check; fix\s+every finding before presenting/)

  assert.equal(DASHBOARD_DESIGNER_BLUEPRINT.toolPolicy.dashboard_source_set_credential, false)
  assert.equal(DASHBOARD_DESIGNER_BLUEPRINT.allowsSelfTriggers, true)
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter((entry) => entry.requiresExplicitGrant)) {
    assert.notEqual(DASHBOARD_DESIGNER_BLUEPRINT.toolPolicy[tool.id], true,
      `${tool.id} must enter through the existing explicit grant, not vendor config`)
  }
})
