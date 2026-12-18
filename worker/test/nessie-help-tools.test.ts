import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { NESSIE_HELP_INSTRUCTION, NESSIE_HELP_TOOL, NESSIE_OPEN_PAGE_TOOL } from '@nessie/schemas'
import { AGENT_BEHAVIOR_INSTRUCTIONS } from '../src/run/execute/agent-behavior-prompt.js'
import { runNessieHelpTool, runNessieOpenPageTool } from '../src/run/pa-tools/nessie-help-tools.js'
import { createRunToolCatalog } from '../src/run/tool-catalog-adapter.js'
import { resolveAgentTools } from '../src/run/tool-policy.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const TOOLS = [NESSIE_HELP_TOOL, NESSIE_OPEN_PAGE_TOOL]

test('every agent can look up help and open a page, whatever its policy says', () => {
  const denied = Object.fromEntries(TOOLS.map((tool) => [tool, false]))
  for (const kind of ['shared', 'personal_assistant'] as const) {
    const held = resolveAgentTools(new Set(), BUILTIN_TOOL_DEFINITIONS, denied, null, kind, { liveRequester: true })
    for (const tool of TOOLS) assert.ok(held.allowedIds.has(tool), `${kind} ${tool}`)
    const withheld = resolveAgentTools(new Set(), BUILTIN_TOOL_DEFINITIONS, null, null, kind,
      { liveRequester: true, withheldToolIds: new Set(TOOLS) })
    for (const tool of TOOLS) assert.ok(!withheld.allowedIds.has(tool), `${kind} ${tool}`)
  }
})

test('a narrowed tool selection keeps them', () => {
  const catalog = createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => TOOLS.includes(tool.id)),
    selectedOperationIds: new Set(['nonexistent']), mcpToolset: { entries: [] } as never, executorDescriptors: [],
  })
  for (const tool of TOOLS) assert.ok(catalog.hasOperation(tool), tool)
})

test('every agent is told once to read the help before it explains Nessie', () => {
  assert.equal(AGENT_BEHAVIOR_INSTRUCTIONS.filter((line) => line === NESSIE_HELP_INSTRUCTION).length, 1)
  for (const tool of TOOLS) assert.match(NESSIE_HELP_INSTRUCTION, new RegExp(tool))
})

test('the help answers in the asked language and says when the guide is out of reach', async () => {
  const asked: unknown[] = []
  const empty = { language: 'cs', guide: [], more: [], pages: [], guideAvailable: false }
  const result = await runNessieHelpTool({ query: 'invite colleague', language: 'cs' }, async (input) => {
    asked.push(input)
    return empty
  })
  assert.deepEqual(asked, [{ query: 'invite colleague', language: 'cs' }])
  assert.match((JSON.parse(result.outputPreview) as { note: string }).note, /cannot be read right now/)
  await assert.rejects(runNessieHelpTool({ topic: 'people' }, async () => empty))
})

test('opening a page refuses anything but an address inside Nessie', async () => {
  for (const page of ['https://evil.example/admin', '//evil.example', 'admin/people', '/admin/../login',
    '/admin/people?delete=1', '/admin/people#x', 'javascript:alert(1)', '']) {
    await assert.rejects(runNessieOpenPageTool({} as BuiltinToolRuntimeContext, { page }), /address inside Nessie/, page)
  }
})
