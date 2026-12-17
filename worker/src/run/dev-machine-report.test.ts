import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { DevAgentCapacitySchema, TicketPlacementCatalogueSchema } from '@nessie/schemas'
import { devMachineReport } from './dev-machine-report.js'
import { MAX_TOOL_RESULT_CHARS, truncateToolResult } from './tool-util.js'

test('keeps Computer admission visible beside an oversized toolchain', () => {
  const admission = { available: true, reason: null, changesAt: null }
  const toolchain = Object.fromEntries(Array.from({ length: 2_000 }, (_, index) => [`tool-${index}`, 'available']))
  const full = DevAgentCapacitySchema.parse({ machines: [{ id: randomUUID(), label: 'Computer', load: null,
    sessions: { running: 1, limit: 2 }, now: { sessions: admission, builds: admission },
    kind: 'personal', platform: 'linux', allowances: [], environments: [], toolchain }],
  unassignedEnvironments: [], placement: null })
  const raw = devMachineReport(full)
  const report = DevAgentCapacitySchema.parse(JSON.parse(truncateToolResult(raw)))
  assert.ok(raw.length < MAX_TOOL_RESULT_CHARS)
  assert.deepEqual(report.machines[0]!.now.sessions, admission)
  assert.equal(Object.keys(report.machines[0]!.toolchain!).length + report.machines[0]!.toolchainOmitted!, 2_000)
  assert.equal(report.nextMachineOffset, undefined)
})

test('counts sensitive toolchain names without disclosing them or dropping the Computer', () => {
  const secretLikeName = ['glpat', 'a'.repeat(24)].join('-')
  const admission = { available: true, reason: null, changesAt: null }
  const full = DevAgentCapacitySchema.parse({
    machines: [{ id: randomUUID(), label: 'Computer', load: null, sessions: { running: 1, limit: 2 },
      now: { sessions: admission, builds: admission }, kind: 'personal', platform: 'linux',
      allowances: [], environments: [], toolchain: { git: 'available', [secretLikeName]: 'missing' } }],
    unassignedEnvironments: [], placement: null,
  })
  const report = DevAgentCapacitySchema.parse(JSON.parse(truncateToolResult(devMachineReport(full))))
  assert.deepEqual(report.machines[0]?.toolchain, { git: 'available' })
  assert.equal(report.machines[0]?.toolchainOmitted, 1)
})

test('ticket capacity keeps the active writer on every page and reports omitted launch choices', () => {
  const admission = { available: true, reason: null, changesAt: null }
  const writer = { requestKey: randomUUID(), sessionId: randomUUID() }
  const machines = Array.from({ length: 200 }, (_, index) => {
    const workspace = { t3ProjectId: 'workspace', installed: ['git'], choices: [{ driver: 'codex',
      choiceId: 'provider', models: [{ model: 'available', effortOptionId: 'effort', efforts: ['high'],
        options: Array.from({ length: index === 199 ? 16 : 1 }, (_, option) => ({ id: `option-${option}`,
          values: Array.from({ length: 32 }, (_, value) => `value-${value}-${'a'.repeat(70)}`) })) }] }] }
    return { id: randomUUID(), platform: 'linux', now: { sessions: admission, builds: admission },
      environments: [{ id: randomUUID(), projects: [{ id: 'workspace', title: 'team/project' }],
        projectsOmitted: index === 199 ? 2 : undefined,
        workspaces: [workspace], writer: index === 199 ? writer : undefined }] }
  })
  const full = TicketPlacementCatalogueSchema.parse({ catalogue: 'ticket-placement/v1',
    machines, unassignedEnvironments: [], placement: { pinnedMachineId: machines[199]!.id, platform: null } })
  const parse = (raw: string) => {
    const report = TicketPlacementCatalogueSchema.parse(JSON.parse(truncateToolResult(raw)))
    assert.ok(raw.length < MAX_TOOL_RESULT_CHARS)
    assert.ok(raw.startsWith('{"catalogue":"ticket-placement/v1",'))
    return report
  }
  const seen = new Set<string>()
  let machineOffset: number | undefined = 0
  while (machineOffset !== undefined) {
    const report = parse(devMachineReport(full, machineOffset))
    const pinned = report.machines.find(machine => machine.id === machines[199]!.id)!
    assert.deepEqual(pinned.environments[0]!.writer, writer)
    const pinnedEnv = pinned.environments[0]!
    assert.equal(pinnedEnv.projects.length + (pinnedEnv.projectsOmitted ?? 0), 3)
    assert.equal(report.placement?.pinnedMachineId, pinned.id)
    assert.ok(report.machines.length > 1)
    assert.equal(report.machines.length + (report.machinesOmitted ?? 0), 200)
    for (const machine of report.machines) {
      assert.deepEqual(machine.now.sessions, admission)
      const environment = machine.environments[0]
      if (environment) assert.equal((environment.workspaces?.length ?? 0) + (environment.workspacesOmitted ?? 0), 1)
      else assert.equal(machine.environmentsOmitted, 1)
      seen.add(machine.id)
    }
    if (report.nextMachineOffset !== undefined) assert.ok(report.nextMachineOffset > machineOffset)
    machineOffset = report.nextMachineOffset
  }
  assert.equal(seen.size, 200)
  const focused = parse(devMachineReport({ ...full, machines: [full.machines[199]!] }, 0, true))
  const selection = focused.machines[0]!.environments[0]!.workspaces![0]!.choices[0]!.models[0]!
  assert.deepEqual({ model: selection.model, efforts: selection.efforts, optionsOmitted: selection.optionsOmitted },
    { model: 'available', efforts: ['high'], optionsOmitted: 16 })
})
