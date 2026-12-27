import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import {
  advertisingPolicySave,
  applyLandedToolAccess,
  drawnToolState,
  planToolAccessSave,
  runToolAccessSave,
  toolAccessChanges,
  type ToolAccessOptions,
  type ToolAccessState,
  type ToolAccessSaveWriters,
} from '../src/components/features/agents/tool-access-save.js'
import type { DesignerToolOption } from '../src/facades/designer/tool-catalog.js'

/**
 * Verification case 34 (docs/plans/2026-09-28-deepcrm-agent-tools/
 * waves-and-verification.md): the Access tab's Save changes splits one edit
 * across the two writers — the batch PATCH for several explicit DeepCRM rows,
 * the single PATCH for one, the generic PUT for standard rows — sends the
 * PATCHes first, and a failed PATCH leaves the PUT unsent and names the tools.
 */

const INSTANCE_A = 'instance-a'
const INSTANCE_B = 'instance-b'
const change = (n: number, enabled = true, instanceId = INSTANCE_A) => ({
  enabled,
  instanceId,
  name: `crm_tool_${n}`,
  registryEntryId: `row-${n}`,
})

type Call = { kind: 'entries' | 'entry' | 'policy'; body: unknown }

const recordingWriters = (fail?: (call: Call) => unknown): { calls: Call[]; writers: ToolAccessSaveWriters } => {
  const calls: Call[] = []
  const record = async (call: Call) => {
    calls.push(call)
    const error = fail?.(call)
    if (error) throw error
  }
  return {
    calls,
    writers: {
      setEntries: (entries) => record({ body: entries, kind: 'entries' }),
      setEntry: (entry) => record({ body: entry, kind: 'entry' }),
      setPolicy: (toolPolicy) => record({ body: toolPolicy, kind: 'policy' }),
    },
  }
}

test('several explicit rows of one team go in one batch PATCH, before the PUT', () => {
  const steps = planToolAccessSave({
    builtinExplicit: [],
    deepCrmExplicit: [change(1), change(2), change(3, false)],
    policy: { 'row-9': false },
  })
  assert.deepEqual(steps.map((step) => step.kind), ['entries', 'policy'])
  assert.deepEqual(
    steps[0]!.kind === 'entries' ? steps[0]!.changes.map((entry) => [entry.registryEntryId, entry.enabled]) : [],
    [['row-1', true], ['row-2', true], ['row-3', false]],
  )
})

test('exactly one explicit row goes through the single-row PATCH', () => {
  const steps = planToolAccessSave({ builtinExplicit: [], deepCrmExplicit: [change(1)], policy: null })
  assert.deepEqual(steps, [{ change: { enabled: true, name: 'crm_tool_1', registryEntryId: 'row-1' }, kind: 'entry' }])
})

test('a batch is per team instance, and standard rows alone are only the PUT', () => {
  const steps = planToolAccessSave({
    builtinExplicit: [],
    deepCrmExplicit: [change(1), change(2), change(3, true, INSTANCE_B)],
    policy: null,
  })
  assert.deepEqual(steps.map((step) => step.kind), ['entries', 'entry'])
  assert.deepEqual(
    planToolAccessSave({ builtinExplicit: [], deepCrmExplicit: [], policy: { 'row-4': false } }),
    [{ kind: 'policy', toolPolicy: { 'row-4': false } }],
  )
  assert.deepEqual(planToolAccessSave({ builtinExplicit: [], deepCrmExplicit: [], policy: null }), [])
})

test('an explicit builtin keeps its own single-row PATCH, first', () => {
  const steps = planToolAccessSave({
    builtinExplicit: [{ enabled: true, name: 'deep_water_run_update', registryEntryId: 'builtin-1' }],
    deepCrmExplicit: [change(1), change(2)],
    policy: { web_search: false },
  })
  assert.deepEqual(steps.map((step) => step.kind), ['entry', 'entries', 'policy'])
})

test('the requests go out in order: every PATCH, then the PUT', async () => {
  const { calls, writers } = recordingWriters()
  const outcome = await runToolAccessSave(planToolAccessSave({
    builtinExplicit: [],
    deepCrmExplicit: [change(1), change(2)],
    policy: { 'row-9': false },
  }), writers)
  assert.deepEqual(outcome, {
    failure: null,
    landed: {
      changes: [1, 2].map((n) => ({ enabled: true, name: `crm_tool_${n}`, registryEntryId: `row-${n}` })),
      policy: true,
    },
    removed: [],
  })
  assert.deepEqual(calls, [
    {
      body: [{ enabled: true, toolRegistryEntryId: 'row-1' }, { enabled: true, toolRegistryEntryId: 'row-2' }],
      kind: 'entries',
    },
    { body: { 'row-9': false }, kind: 'policy' },
  ])
})

test('a failed PATCH leaves the PUT unsent and names the tools it could not save', async () => {
  const refusal = new ApiClientError('Only owners grant explicit tools.', 'FORBIDDEN', 403)
  const { calls, writers } = recordingWriters((call) => (call.kind === 'entries' ? refusal : null))
  const outcome = await runToolAccessSave(planToolAccessSave({
    builtinExplicit: [],
    deepCrmExplicit: [change(1), change(2)],
    policy: { 'row-9': false },
  }), writers)
  assert.deepEqual(calls.map((call) => call.kind), ['entries'], 'the PUT must not follow a failed PATCH')
  assert.equal(outcome.failure?.error, refusal)
  assert.deepEqual(outcome.failure?.names, ['crm_tool_1', 'crm_tool_2'])
  // Nothing landed, so the page draws every switch back as it was.
  assert.deepEqual(outcome.landed, { changes: [], policy: false })
})

test('a row DeepCRM retired mid-save is dropped, the rest of the batch resent, the PUT still sent', async () => {
  const gone = new ApiClientError('Tool registry entry not found.', 'TOOL_REGISTRY_ENTRY_NOT_FOUND', 404, {
    toolRegistryEntryId: 'row-2',
  })
  const { calls, writers } = recordingWriters((call) =>
    call.kind === 'entries' && (call.body as { toolRegistryEntryId: string }[]).some((entry) =>
      entry.toolRegistryEntryId === 'row-2') ? gone : null)
  const outcome = await runToolAccessSave(planToolAccessSave({
    builtinExplicit: [],
    deepCrmExplicit: [change(1), change(2), change(3)],
    policy: { 'row-9': false },
  }), writers)
  assert.deepEqual(outcome.failure, null)
  assert.deepEqual(outcome.removed, [{ enabled: true, name: 'crm_tool_2', registryEntryId: 'row-2' }])
  assert.deepEqual(outcome.landed.changes.map((landed) => landed.registryEntryId), ['row-1', 'row-3'])
  assert.equal(outcome.landed.policy, true)
  assert.deepEqual(calls.map((call) => call.kind), ['entries', 'entries', 'policy'])
  assert.deepEqual(
    (calls[1]!.body as { toolRegistryEntryId: string }[]).map((entry) => entry.toolRegistryEntryId),
    ['row-1', 'row-3'],
  )
})

test('a missing builtin registry link refuses the change without claiming DeepCRM saved it', async () => {
  const gone = new ApiClientError('Entry missing.', 'TOOL_REGISTRY_ENTRY_NOT_FOUND', 404)
  const { calls, writers } = recordingWriters(() => gone)
  const outcome = await runToolAccessSave(planToolAccessSave({
    builtinExplicit: [{ enabled: true, key: 'project_creator', name: 'Create projects', registryEntryId: 'row-p' }],
    deepCrmExplicit: [],
    policy: { web_search: false },
  }), writers)
  assert.equal(outcome.failure?.error, gone)
  assert.deepEqual(outcome.removed, [])
  assert.deepEqual(calls.map(call => call.kind), ['entry'])
})

test('a 404 that names no row of the batch is a failure, not a removal', async () => {
  const other = new ApiClientError('Agent not found.', 'AGENT_TOOL_POLICY_TARGET_NOT_FOUND', 404)
  const { calls, writers } = recordingWriters((call) => (call.kind === 'entries' ? other : null))
  const outcome = await runToolAccessSave(planToolAccessSave({
    builtinExplicit: [],
    deepCrmExplicit: [change(1), change(2)],
    policy: { 'row-9': false },
  }), writers)
  assert.equal(calls.length, 1)
  assert.deepEqual(outcome.failure?.names, ['crm_tool_1', 'crm_tool_2'])
  assert.deepEqual(outcome.removed, [])
})

test('a failed PUT is reported without tool names', async () => {
  const { writers } = recordingWriters((call) => (call.kind === 'policy' ? new Error('boom') : null))
  const outcome = await runToolAccessSave(planToolAccessSave({
    builtinExplicit: [{ enabled: true, key: 'project_creator', name: 'Create projects', registryEntryId: 'row-p' }],
    deepCrmExplicit: [],
    policy: { 'row-9': false },
  }), writers)
  assert.deepEqual(outcome.failure?.names, [])
  // The PATCH before it landed; the policy did not.
  assert.deepEqual(outcome.landed, {
    changes: [{ enabled: true, key: 'project_creator', name: 'Create projects', registryEntryId: 'row-p' }],
    policy: false,
  })
})

const crmRow = (key: string, access: 'explicit' | 'standard', enabled: boolean, stale = false): DesignerToolOption => ({
  allowMode: access === 'explicit', defaultEnabled: enabled, description: key, group: 'DeepCRM',
  deepCrm: { access, enabled, instanceId: INSTANCE_A, stale, teamId: 'team-a' },
  key, kind: 'mcp', label: key, registryEntryId: key,
})

test('a mixed save resumes from the last successful grant and reopening reads fresh tool verdicts', async () => {
  const options: ToolAccessOptions = {
    tools: [
      { allowMode: true, defaultEnabled: false, description: 'Create projects', group: 'Projects',
        key: 'project_creator', kind: 'builtin', label: 'Create projects', protectedExplicit: true, registryEntryId: 'row-p' },
      { allowMode: false, defaultEnabled: true, description: 'List tasks', group: 'Projects',
        key: 'list_tasks', kind: 'builtin', label: 'List tasks' },
    ],
    deepCrm: [crmRow('export', 'explicit', false, true), crmRow('read', 'standard', true)],
  }
  // The old export grant still exists in the raw policy but the current verdict is off.
  let have: ToolAccessState = { tools: { export: true }, deepCrm: {} }
  const want: ToolAccessState = {
    tools: { ...have.tools, project_creator: true, list_tasks: false }, deepCrm: { export: true, read: false },
  }
  const attempt = async (fail?: (call: Call) => unknown) => {
    const changes = toolAccessChanges(options, want, have)
    assert.ok(changes)
    const { calls, writers } = recordingWriters(fail)
    const result = await runToolAccessSave(planToolAccessSave(changes), writers)
    have = applyLandedToolAccess(options, have, want, result.landed)
    return calls
  }
  const grant = (id: string) => ({ kind: 'entry', body: { enabled: true, toolRegistryEntryId: id } })
  const policy = { kind: 'policy', body: { list_tasks: false, read: false } }
  assert.deepEqual(await attempt(call => call.kind === 'entry' && (call.body as { toolRegistryEntryId: string })
    .toolRegistryEntryId === 'export' ? new Error('Grant refused') : null), [grant('row-p'), grant('export')])
  assert.deepEqual(drawnToolState(options, have), { project_creator: true, export: false, read: true })
  assert.deepEqual(await attempt(call => call.kind === 'policy' ? new Error('Policy refused') : null),
    [grant('export'), policy], 'the successful builtin grant is not repeated')
  assert.deepEqual(drawnToolState(options, have), { project_creator: true, export: true, read: true })
  assert.deepEqual(await attempt(), [policy], 'only ordinary rows remain unsaved')
  assert.equal(toolAccessChanges(options, want, have), null)

  const reopened = { ...options, deepCrm: [crmRow('export', 'explicit', true), crmRow('read', 'standard', false)] }
  const fresh = { tools: { project_creator: true, export: true, ...policy.body }, deepCrm: {} }
  assert.deepEqual(drawnToolState(reopened, fresh), drawnToolState(options, have))
  assert.equal(toolAccessChanges(reopened, fresh, have), null, 're-entry has nothing to resubmit')
})

test('a locked DeepCRM grant cannot ride along with an ordinary change', () => {
  const options = {
    tools: [],
    deepCrm: [{ ...crmRow('export', 'explicit', false), locked: true }, crmRow('read', 'standard', true)],
  }
  assert.deepEqual(toolAccessChanges(options, { tools: {}, deepCrm: { export: true, read: false } },
    { tools: {}, deepCrm: {} }), { builtinExplicit: [], deepCrmExplicit: [], policy: { read: false } })
})

test('an advertising switch sends only that changed operation, including explicit re-enablement', () => {
  const tools = ['adgoes_deployment_get', 'adgoes_campaign_update', 'list_tasks'].map(key =>
    ({ key, label: key, description: key, group: 'Tools', kind: 'mcp' as const, defaultEnabled: true, allowMode: false }))
  const have = { deepCrm: {}, tools: { adgoes_campaign_update: false } }
  const want = { deepCrm: {}, tools: { ...have.tools, adgoes_deployment_get: false } }
  assert.deepEqual(advertisingPolicySave({ deepCrm: [], tools }, want, have), {
    advertisingToolChanges: { adgoes_deployment_get: false },
  })
  assert.deepEqual(advertisingPolicySave({ deepCrm: [], tools }, have, want), {
    advertisingToolChanges: { adgoes_deployment_get: true },
  })
})
