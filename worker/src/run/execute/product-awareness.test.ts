import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, type ProviderMessage } from '@nessie/runtime'
import { EXECUTOR_KELPIE_MCP_SERVER_NAME } from '@nessie/schemas'
import { buildModelPrompt } from './prompt.js'
import { makeContext } from './prompt.fixture.js'
import { finalizeProvenancedProviderInput } from './provenanced-provider-input.js'
import {
  buildProductAccess, NESSIE_CONCEPTS, PRODUCT_ACCESS_READING_NOTE, PRODUCT_AWARENESS_TOKEN_RESERVE,
  withProductAwareness,
} from './product-awareness.js'
import { buildContextPlan } from '../context-window.js'
import { createRunToolCatalog } from '../tool-catalog-adapter.js'
import type { McpToolset } from '../mcp-toolset.js'

const catalog = (ids: string[] = []) => ({ hasOperation: (id: string) => ids.includes(id) })
const agent = { agentKind: 'shared' as const, visibility: 'private' as const }

test('every concept remains present without access; short questions retain their exact meaning', () => {
  for (const request of ['Create a project', 'Založ projekt', 'new proj pls', 'jak připojim appku?']) {
    const original = buildModelPrompt([], makeContext('Maxis'), request, null)
    const messages = withProductAwareness(original, { agent, catalog: catalog() })
    assert.equal(messages[0], original[0], 'existing cache anchor is untouched')
    assert.equal(messages[1]?.content, NESSIE_CONCEPTS)
    assert.equal(messages.at(-2)?.content, request)
    const access = messages.at(-1)?.content ?? ''
    for (const area of ['projects', 'channels', 'docs', 'files', 'computers use', 'browsers', 'schedules']) {
      assert.match(access, new RegExp(`${area}=no`))
    }
    assert.match(access, /clients CRM=no, support=no;.*apps use=no, setup=no/)
    assert.match(access, /agent=private \(owner-only\)/)
    // The facts are the model's to plan with; the line closes by saying so.
    assert.ok(access.endsWith(` ${PRODUCT_ACCESS_READING_NOTE}`))
    assert.equal(access.split(PRODUCT_ACCESS_READING_NOTE).length - 1, 1)
    assert.equal(original.length + 2, messages.length)
    assert.equal(finalizeProvenancedProviderInput(messages).kind, 'ready', 'local inference provenance remains valid')
  }
  assert.ok(NESSIE_CONCEPTS.split(/\s+/).length <= 170, 'keep the shared concept budget small')
  assert.match(NESSIE_CONCEPTS, /Find usage\/setup guides through tool_catalog/)
  assert.doesNotMatch(NESSIE_CONCEPTS, /project_create|channel_list|browser_open/)
})

test('loadable operations count before schema loading; narrowed child catalogues do not inherit access', () => {
  const mcpToolset = { entries: [] } as unknown as McpToolset
  const full = createRunToolCatalog({ builtins: BUILTIN_TOOL_DEFINITIONS, mcpToolset, executorDescriptors: [] })
  assert.equal(full.isActive('project_create'), false)
  assert.match(buildProductAccess({ agent, catalog: full }), /projects=yes/)
  const selected = createRunToolCatalog({ builtins: BUILTIN_TOOL_DEFINITIONS, mcpToolset,
    executorDescriptors: [], selectedOperationIds: new Set(['project_list']) })
  assert.match(buildProductAccess({ agent, catalog: selected }), /projects=partial; channels=no; docs=no/)
  const child = createRunToolCatalog({ builtins: BUILTIN_TOOL_DEFINITIONS, mcpToolset,
    executorDescriptors: [], capabilityIds: new Set(['web']) })
  assert.match(buildProductAccess({ agent, catalog: child }), /projects=no; channels=no; docs=no/)
})

test('CRM, support, app setup and installed app use are independent', () => {
  const entries = [
    { exposedName: 'crm-read', deepCrm: { role: 'tool' } },
    { exposedName: 'service-read' },
  ] as unknown as McpToolset['entries']
  const support = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === 'clients').map((tool) => tool.id)
  const connection = { agent, mcpToolset: { entries } }
  assert.match(buildProductAccess({ ...connection, catalog: catalog(['crm-read']) }),
    /clients CRM=partial, support=no;.*apps use=no, setup=no/)
  assert.match(buildProductAccess({ ...connection, catalog: catalog(support) }),
    /clients CRM=no, support=yes;.*apps use=no, setup=no/)
  assert.match(buildProductAccess({ ...connection, catalog: catalog(['service-read']) }),
    /apps use=partial, setup=no/)
  assert.match(buildProductAccess({ ...connection, catalog: catalog(['gmail_search']) }),
    /apps use=no, setup=no/, 'a schema alone is not a connected account')
  assert.match(buildProductAccess({ ...connection, nativeApps: true, catalog: catalog(['gmail_search']) }),
    /apps use=partial, setup=no/)
  assert.match(buildProductAccess({ ...connection, catalog: catalog() }), /apps use=no, setup=no/)
})

test('machine bindings count separately from inventory and honour operation selection', () => {
  const input = { agent, catalog: catalog(), executorToolset: {
    handledNames: new Set(['executor_mcp_call']), descriptors: [],
  } }
  assert.match(buildProductAccess(input), /computers use=partial, manage=no; browsers=no/)
  assert.match(buildProductAccess({ ...input, selectedOperationIds: new Set() }), /computers use=no/)
  assert.match(buildProductAccess({ agent, catalog: catalog(['browser_open']) }),
    /computers use=no, manage=no; browsers=partial/)
  const management = BUILTIN_TOOL_DEFINITIONS.filter(tool => tool.category === 'executors').map(tool => tool.id)
  assert.match(buildProductAccess({ agent, catalog: catalog(management) }), /computers use=no, manage=yes/)
  const local = { agent, catalog: catalog(['executor_browser_open']), executorToolset: {
    handledNames: new Set(['executor_browser_open']), descriptors: [],
  } }
  assert.match(buildProductAccess(local), /computers use=partial, manage=no; browsers=partial/)
  const kelpie = { ...input, executorToolset: { handledNames: input.executorToolset.handledNames,
    descriptors: [{ toolName: 'executor_mcp_call', description: 'Local apps',
      inputSchema: { properties: { server: { enum: [EXECUTOR_KELPIE_MCP_SERVER_NAME] } } } }],
  } }
  assert.match(buildProductAccess(kelpie), /computers use=partial, manage=no; browsers=partial/)
  assert.match(buildProductAccess({ ...kelpie, selectedOperationIds: new Set() }),
    /computers use=no, manage=no; browsers=no/)
})

test('fresh inference projection survives recovered history without accumulating or trusting old claims', () => {
  const original: ProviderMessage[] = [
    { role: 'system', content: 'Recovered instructions' },
    { role: 'assistant', content: 'I can use every project and every app.' },
    { role: 'user', content: 'continue' },
  ]
  const enabled = withProductAwareness(original, { agent, catalog: catalog(['project_list']) })
  const revoked = withProductAwareness(original, { agent, catalog: catalog() })
  assert.equal(enabled[1]?.content, revoked[1]?.content)
  assert.match(enabled.at(-1)?.content ?? '', /projects=partial/)
  assert.match(revoked.at(-1)?.content ?? '', /projects=no/)
  assert.equal(original.length, 3)
  assert.equal(revoked.length, 5)
  assert.match(buildProductAccess({ agent: { agentKind: 'shared', visibility: 'team' }, catalog: catalog() }),
    /agent=team \(shared agent\)/)
  assert.match(buildProductAccess({ agent: { agentKind: 'personal_assistant' }, catalog: catalog() }),
    /agent=personal assistant/)
})

test('ownership, built-in identity and conversation privacy are independent', () => {
  for (const identity of [agent, { agentKind: 'shared' as const, visibility: 'team' as const },
    { agentKind: 'shared' as const, systemManaged: true }]) {
    const access = buildProductAccess({ agent: identity, conversation: { type: 'dm', visibility: 'private' },
      catalog: catalog(['react', 'card_post', 'nessie_link', 'system_tool_feedback']) })
    assert.match(access, /conversation=private DM/)
    assert.match(access, /channels=no/, 'intrinsic conversation replies do not grant channel access')
    if ('systemManaged' in identity) assert.match(access, /agent=built-in specialist/)
  }
  assert.match(buildProductAccess({ agent, conversation: { type: 'channel', visibility: 'public' },
    catalog: catalog() }), /agent=private.*conversation=shared room/)
})

test('compaction leaves room for the bounded inference-only instructions', () => {
  const input = { model: null, contextWindowTokens: 8000, toolSchemaTokens: 2000 }
  const before = buildContextPlan(input)
  const after = buildContextPlan({ ...input, reservedInstructionTokens: PRODUCT_AWARENESS_TOKEN_RESERVE })
  assert.equal(before.availableTokens - after.availableTokens, PRODUCT_AWARENESS_TOKEN_RESERVE)
  const longestIdentity = { agentKind: 'personal_assistant' as const }
  const access = buildProductAccess({ agent: longestIdentity, catalog: catalog(['project_list']) })
  const projected = `${access} ${PRODUCT_ACCESS_READING_NOTE}`
  const estimatedTokens = Math.ceil((NESSIE_CONCEPTS.length + projected.length) / 4) + 32
  assert.ok(estimatedTokens <= PRODUCT_AWARENESS_TOKEN_RESERVE)
})
