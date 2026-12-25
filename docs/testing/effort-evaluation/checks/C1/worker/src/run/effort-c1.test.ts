import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { DevAgentCapacitySchema } from '@nessie/schemas'
import { devMachineReport } from './dev-machine-report.js'
import { truncateToolResult } from './tool-util.js'

const admission = { available: true, reason: null, changesAt: null }
const machine = (toolchain: Record<string, string> | null) => ({ id: randomUUID(), label: 'Computer', load: null,
  sessions: { running: 1, limit: 2 }, now: { sessions: admission, builds: admission },
  kind: 'personal', platform: 'linux', allowances: [], environments: [], toolchain })
const full = (...machines: unknown[]) =>
  DevAgentCapacitySchema.parse({ machines, unassignedEnvironments: [], placement: null })
const read = (raw: string) => {
  assert.equal(truncateToolResult(raw), raw)
  return DevAgentCapacitySchema.parse(JSON.parse(raw))
}
const large = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`tool-${index}`, 'available']))

test('an ordinary toolchain is complete and reports nothing omitted', () => {
  const report = read(devMachineReport(full(machine({ node: 'available', git: 'missing' }))))
  assert.deepEqual(report.machines[0]!.toolchain, { node: 'available', git: 'missing' })
  assert.equal('toolchainOmitted' in report.machines[0]!, false)
})

test('an unknown toolchain stays null', () => {
  const report = read(devMachineReport(full(machine(null))))
  assert.equal(report.machines[0]!.toolchain, null)
  assert.equal(report.machines[0]!.toolchainOmitted, undefined)
})

test('two Computers with oversized toolchains both keep their admission and exact counts', () => {
  const report = read(devMachineReport(full(machine(large(5_000)), machine(large(3_000)))))
  assert.equal(report.machines.length, 2)
  for (const [index, total] of [5_000, 3_000].entries()) {
    const item = report.machines[index]!
    assert.deepEqual(item.now, { sessions: admission, builds: admission })
    assert.equal(Object.keys(item.toolchain!).length + (item.toolchainOmitted ?? 0), total)
  }
  assert.ok(Object.keys(report.machines[0]!.toolchain!).length > 20)
})
