import test from 'node:test'
import { ActionRunner } from '../src/folder-sync/engine-runner.js'
import { describeFailure, runSimulation } from './support/folder-sync-sim/run.js'

export const debugLog: string[] = []
if (process.env.SIM_DEBUG) {
  const original = ActionRunner.prototype.run
  ActionRunner.prototype.run = async function (actions, pending) {
    const show = actions.map((a) => {
      const x = a as Record<string, unknown>
      const extra = a.type === 'setEntryState' ? `${String(x.state)}/${(x.detail as { code?: string } | null)?.code}` : a.type === 'recordConflict' ? String((x.conflict as { reason: string }).reason) : ''
      return `${a.type}(${String(x.relPath ?? x.fromRelPath ?? '')}${x.toRelPath ? `->${String(x.toRelPath)}` : ''}${x.copyRelPath ? `=>${String(x.copyRelPath)}` : ''}${extra ? ` ${extra}` : ''})`
    })
    if (show.length) (globalThis as { simLog?: (m: string) => void }).simLog?.(`    plan: ${show.join('; ')}`)
    return original.call(this, actions, pending)
  }
  const proto = ActionRunner.prototype as unknown as { failed: (a: { type: string; relPath?: string }, e: unknown) => Promise<void> }
  const failed = proto.failed
  proto.failed = async function (action, error) {
    (globalThis as { simLog?: (m: string) => void }).simLog?.(`    ! ${action.type}(${action.relPath ?? ''}) failed: ${(error as Error)?.constructor?.name} ${(error as Error)?.message}`)
    return failed.call(this, action, error)
  }
}

test('scratch', async () => {
  const start = Number(process.env.SIM_START ?? 1)
  const count = Number(process.env.SIM_RUNS ?? 10)
  const steps = Number(process.env.SIM_STEPS ?? 10)
  let fails = 0; let total = 0
  const list = process.env.SEEDS ? process.env.SEEDS.split(',').map(Number) : Array.from({ length: count }, (_, i) => start + i)
  for (const seed of list) {
    const r = await runSimulation(seed, { steps, keep: process.env.KEEP === '1' })
    total += r.ms
    if (r.problems.length > 0) { fails += 1; console.log(describeFailure(r, Number(process.env.TRACE ?? 60))) }
    else console.log(`seed ${seed} ok ${Math.round(r.ms)}ms actionFailures=${r.actionFailures}`)
  }
  console.log(`fails ${fails}/${list.length}, avg ${Math.round(total / list.length)}ms`)
})
