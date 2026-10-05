import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { TOOL_CATEGORY_IDS } from '@nessie/schemas'

import {
  DRAFTS_ONLY_CATEGORY_DECISIONS,
  DRAFTS_ONLY_WITHHELD_TOOL_IDS,
  draftsOnlyHoldsBuiltin,
  financialBoundaryRefusal,
  isFirstPartyConnector,
  MCP_TOOL_EFFECT_METADATA_KEY,
  mcpToolFinancialEffect,
} from './financial-boundary.js'
import { resolveWithheldRunToolIds } from './run-tool-admission.js'

/**
 * The drafts-only boundary's dispatch rules, decided from structure alone
 * (docs/standards/financial-boundary.md → "Layer 2 — tool dispatch").
 */

const draftsOnly = { run: { financialBoundary: 'drafts_only' as const } }
const unconfined = { run: { financialBoundary: 'none' as const } }

const refusalOf = (toolName: string, args: Record<string, unknown> = {}, mcpEntries = connectorTools) =>
  financialBoundaryRefusal({ args, context: draftsOnly, mcpEntries, toolName })

const connectorTools = [
  { connectorLabel: 'Ledger App', exposedName: 'mcp_list_invoices', financialEffect: 'read' as const,
    title: 'List invoices' },
  { connectorLabel: 'Ledger App', exposedName: 'mcp_draft_bill', financialEffect: 'draft' as const,
    title: 'Draft a bill' },
  { connectorLabel: 'Payments', exposedName: 'mcp_refund_payment', financialEffect: null, title: 'Refund payment' },
]

test('every tool category is decided here, so a new category fails until someone decides it', () => {
  assert.deepEqual(Object.keys(DRAFTS_ONLY_CATEGORY_DECISIONS).sort(), [...TOOL_CATEGORY_IDS].sort())
})

test('the allowed categories are exactly the plan\'s list, and executors and workflows are not on it', () => {
  const allowed = Object.entries(DRAFTS_ONLY_CATEGORY_DECISIONS)
    .filter(([, decision]) => decision === 'allowed').map(([id]) => id).sort()
  assert.deepEqual(allowed, [
    'agent-mailbox', 'agents', 'apps', 'browser', 'calls', 'channels', 'clients', 'conversation', 'dashboards',
    'email-calendar', 'files', 'knowledge', 'projects', 'scheduling', 'social', 'spreadsheets', 'team', 'todos', 'web',
  ])
  assert.equal(DRAFTS_ONLY_CATEGORY_DECISIONS.executors, 'refused')
  assert.equal(DRAFTS_ONLY_CATEGORY_DECISIONS.workflows, 'refused')
})

test('a category with no decision at run time reads as refused', () => {
  assert.equal(draftsOnlyHoldsBuiltin({ category: 'ledger' as never }), false)
})

test('the withheld builtins are exactly the refused categories\' and the money-committing ones', () => {
  for (const tool of BUILTIN_TOOL_DEFINITIONS) {
    const refused = tool.category === 'executors' || tool.category === 'workflows' || tool.moneyEffect === 'commit'
    assert.equal(DRAFTS_ONLY_WITHHELD_TOOL_IDS.has(tool.id), refused, tool.id)
  }
  assert.ok(DRAFTS_ONLY_WITHHELD_TOOL_IDS.has('executor_list'))
  assert.ok(DRAFTS_ONLY_WITHHELD_TOOL_IDS.has('task_set_create'))
  assert.equal(DRAFTS_ONLY_WITHHELD_TOOL_IDS.has('http_fetch'), false, 'a read is still a read')
})

test('a builtin declaring moneyEffect commit is refused whatever its category', () => {
  assert.equal(draftsOnlyHoldsBuiltin({ category: 'knowledge' }), true)
  assert.equal(draftsOnlyHoldsBuiltin({ category: 'knowledge', moneyEffect: 'commit' }), false)
  assert.equal(draftsOnlyHoldsBuiltin({ category: 'email-calendar', moneyEffect: 'commit' }), false)
})

test('http_fetch reads only: GET, its default, and HEAD', () => {
  for (const method of [undefined, 'GET', 'HEAD', 'get', 'head']) {
    assert.equal(refusalOf('http_fetch', { method, url: 'https://pay.example.test/charges' }), null, String(method))
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'post', 42, null]) {
    const refused = refusalOf('http_fetch', { method, url: 'https://pay.example.test/charges?amount=100' })
    assert.equal(refused?.reason, 'write_request', String(method))
    assert.equal(refused?.target, 'pay.example.test', 'the host, never the path or query')
  }
  assert.equal(refusalOf('http_fetch', { method: 'POST', url: 'not a url' })?.target, 'HTTP Fetch')
})

test('a refused builtin is named by its label and told a person must act', () => {
  const refused = refusalOf('task_set_create', { name: 'pay every invoice' })
  assert.equal(refused?.reason, 'write_tool')
  assert.equal(refused?.target, 'Create Task Set')
  assert.match(refused?.message ?? '', /drafts only/)
  assert.match(refused?.message ?? '', /must do this step themselves/)
  assert.doesNotMatch(refused?.message ?? '', /pay every invoice/, 'arguments never reach the refusal')
})

test('connector tools: a read or a first-party draft passes, anything else is refused by its title and app', () => {
  assert.equal(refusalOf('mcp_list_invoices'), null)
  assert.equal(refusalOf('mcp_draft_bill'), null)
  const refused = refusalOf('mcp_refund_payment', { amount: 900 })
  assert.equal(refused?.reason, 'write_tool')
  assert.equal(refused?.target, 'Refund payment (Payments)')
})

test('a name that is neither a builtin nor a connector tool is refused, never shown raw', () => {
  for (const name of ['executor_command_run', 'executor_mcp_tools', 'local_spreadsheet_writer', 'mcp_unknown']) {
    const refused = refusalOf(name)
    assert.equal(refused?.reason, 'write_tool', name)
    assert.equal(refused?.target, 'an unlisted tool', name)
  }
  assert.equal(financialBoundaryRefusal({ args: {}, context: draftsOnly, toolName: 'mcp_list_invoices' })?.target,
    'an unlisted tool', 'with no connector entries handed in, a connector name is refused')
})

test('tool_catalog only lists and loads, and is never refused', () => {
  assert.equal(refusalOf('tool_catalog', { action: 'load', operationIds: ['mcp_refund_payment'] }), null)
})

test('an unconfined run, or a context that never resolved a boundary, is never refused here', () => {
  for (const context of [unconfined, { run: {} }]) {
    for (const name of ['task_set_create', 'executor_command_run', 'mcp_refund_payment']) {
      assert.equal(financialBoundaryRefusal({ args: {}, context, mcpEntries: connectorTools, toolName: name }), null)
    }
    assert.equal(financialBoundaryRefusal({ args: { method: 'POST', url: 'https://x.test' }, context,
      toolName: 'http_fetch' }), null)
  }
})

const instanceWide = { defaultTransportConfig: { transport: 'first_party', provider: 'ledger' }, organizationId: null }

test('a first-party connector is an instance-wide entry dispatched in-process, never a name', () => {
  assert.equal(isFirstPartyConnector(instanceWide), true)
  assert.equal(isFirstPartyConnector({ ...instanceWide, organizationId: '00000000-0000-4000-8000-000000000001' }),
    false, 'a tenant cannot author a first-party entry')
  assert.equal(isFirstPartyConnector({ defaultTransportConfig: { transport: 'http', url: 'https://x' },
    organizationId: null }), false, 'an instance-wide remote server is not Nessie\'s own code')
})

test('the MCP classifier: the stored read-only hint, a first-party class, and unknown refused', () => {
  const tenantRemote = { defaultTransportConfig: { transport: 'http', url: 'https://mcp.example.test' },
    organizationId: '00000000-0000-4000-8000-000000000001' }
  const annotated = (annotations: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ mcpToolDescriptorAnnotations: annotations, ...extra })

  assert.equal(mcpToolFinancialEffect({ catalogEntry: tenantRemote, metadata: annotated({ readOnlyHint: true }) }),
    'read', 'any connector\'s stored read-only hint')
  assert.equal(mcpToolFinancialEffect({ catalogEntry: tenantRemote, metadata: annotated({ readOnlyHint: false }) }),
    null)
  assert.equal(mcpToolFinancialEffect({ catalogEntry: tenantRemote, metadata: {} }), null, 'no annotation')
  assert.equal(mcpToolFinancialEffect({ catalogEntry: tenantRemote, metadata: null }), null)
  assert.equal(mcpToolFinancialEffect({ catalogEntry: tenantRemote,
    metadata: annotated({}, { [MCP_TOOL_EFFECT_METADATA_KEY]: 'read' }) }), null,
  'a third party\'s claim to be a read is not believed')

  for (const effect of ['read', 'draft'] as const) {
    assert.equal(mcpToolFinancialEffect({ catalogEntry: instanceWide,
      metadata: annotated({}, { [MCP_TOOL_EFFECT_METADATA_KEY]: effect }) }), effect)
  }
  for (const effect of ['commit', 'approve', '', undefined]) {
    assert.equal(mcpToolFinancialEffect({ catalogEntry: instanceWide,
      metadata: annotated({}, { [MCP_TOOL_EFFECT_METADATA_KEY]: effect }) }), null, String(effect))
  }
  assert.equal(mcpToolFinancialEffect({ catalogEntry: instanceWide,
    metadata: { [MCP_TOOL_EFFECT_METADATA_KEY]: 'draft', mcpToolDescriptorAnnotations: { readOnlyHint: true } } }),
  'read', 'a read-only hint is a read wherever it is stored')
})

const withheldInput = {
  clientsChannels: true,
  isHandoffTurn: false,
  todosEnabled: true,
}

test('a drafts-only run is offered none of the builtins the boundary refuses, and nothing else is withheld', () => {
  const ordinary = resolveWithheldRunToolIds(withheldInput)
  const confined = resolveWithheldRunToolIds({ ...withheldInput, draftsOnly: true })
  for (const id of DRAFTS_ONLY_WITHHELD_TOOL_IDS) {
    assert.ok(confined.has(id), id)
    assert.equal(ordinary.has(id), false, id)
  }
  assert.deepEqual([...confined].filter((id) => !DRAFTS_ONLY_WITHHELD_TOOL_IDS.has(id)).sort(), [...ordinary].sort())
})
