import assert from 'node:assert/strict'
import test from 'node:test'

import { BROWSER_CONTROL_TOOL_ID, BROWSER_TOOL_DEFINITIONS } from '../src/builtin-browser-tools.js'
import { KELPIE_BROWSER_TOOL_ID, KELPIE_TOOL_DEFINITIONS } from '../src/builtin-kelpie-tools.js'
import { mapToolsToOpenAi } from '../src/inference/connectors/openai-chat-protocol.js'

test('common browser schema retains its shared contract at the model-provider boundary', () => {
  const tool = BROWSER_TOOL_DEFINITIONS.find((item) => item.id === BROWSER_CONTROL_TOOL_ID)!
  const mapped = mapToolsToOpenAi([{ toolName: tool.id, description: tool.description, inputSchema: tool.parameters }])!
  assert.deepEqual(mapped[0]!.function.parameters, tool.parameters)
  assert.ok(tool.parameters.properties.request)
  assert.deepEqual(tool.parameters.required, ['request'])
  assert.ok(!JSON.stringify(tool.parameters).includes('locator.fill'), 'unadmitted locator methods do not inflate the model schema')
})

test('Kelpie control exposes the shared request schema and keeps account wrappers separate', () => {
  const tool = KELPIE_TOOL_DEFINITIONS.find(item => item.id === KELPIE_BROWSER_TOOL_ID)!
  const mapped = mapToolsToOpenAi([{ toolName: tool.id, description: tool.description, inputSchema: tool.parameters }])!
  assert.deepEqual(mapped[0]!.function.parameters, tool.parameters)
  assert.ok(tool.parameters.properties.request)
  assert.deepEqual(tool.parameters.required, ['request'])
  assert.ok(!('operation' in (tool.parameters.properties as Record<string, unknown>)))
  assert.ok(JSON.stringify(tool.parameters).includes('tab.screenshot'))
  assert.ok(tool.parameters.properties.deviceId)
  assert.ok(tool.parameters.properties.tabVersion)
})
