import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

test('Agent Designer trigger update exposes every editable lifecycle field', () => {
  const tool = BUILTIN_TOOL_DEFINITIONS.find(({ id }) => id === 'agent_trigger_update')
  assert.ok(tool)
  assert.deepEqual(Object.keys(tool.parameters.properties ?? {}).sort(), [
    'config', 'description', 'enabled', 'name', 'nextRunAt', 'status',
    'targetChannelId', 'targetThreadId', 'triggerId', 'visibility',
  ])
  // Whose the trigger is, as the editor asks it (docs/standards/trigger-visibility.md).
  const visibility = tool.parameters.properties['visibility'] as { enum?: string[]; description?: string } | undefined
  assert.deepEqual(visibility?.enum, ['private', 'team'])
  assert.match(visibility?.description ?? '', /Omit visibility to keep it/)
  assert.doesNotMatch(visibility?.description ?? '', /default/)
  assert.deepEqual(tool.parameters.required, ['triggerId'])
  assert.equal(tool.identityDelegatedOnly, true)
})

test('trigger creation describes the actual defaults and requires a live requester', () => {
  const tool = BUILTIN_TOOL_DEFINITIONS.find(({ id }) => id === 'agent_trigger_create')
  assert.ok(tool)
  assert.equal(tool.requiresLiveRequester, true)
  const visibility = tool.parameters.properties?.['visibility'] as { description?: string } | undefined
  assert.match(visibility?.description ?? '', /scheduled and interval triggers default to private/)
  assert.match(visibility?.description ?? '', /catalogue event and Sentry webhook triggers are team-wide/)
})
