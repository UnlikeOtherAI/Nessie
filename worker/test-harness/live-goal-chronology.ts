import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'

const productRevision = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const selectionSha256 = '84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c'
const censusSha256 = 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'

export async function openLiveGoalChronology(scope: unknown, target: unknown, resources: unknown,
  provider: { upstreamUrl: string; proxyOrigin?: string }, calibrationTarget: unknown, instructionsSha256: string) {
  const directory = process.env.NESSIE_LIVE_GOAL_OBSERVER_DIR
  if (!directory) return null
  const ackDirectory = process.env.NESSIE_LIVE_GOAL_ACK_DIR
  const selectionPath = process.env.NESSIE_LIVE_GOAL_SELECTION
  const fixtureRevision = process.env.NESSIE_LIVE_GOAL_FIXTURE_REVISION
  assert.ok(ackDirectory && ackDirectory !== directory && selectionPath && provider.proxyOrigin && calibrationTarget)
  assert.match(fixtureRevision ?? '', /^[0-9a-f]{40}$/)
  const bytes = readFileSync(selectionPath, 'utf8')
  assert.equal(digest(bytes), selectionSha256)
  const chronology = (JSON.parse(bytes).chronology as Array<{ key: string[] }>)
    .filter(row => row.key[0] === '17.01').map(row => row.key)
  assert.equal(chronology.length, 4)
  mkdirSync(directory)
  const provenance = { productRevision, fixtureRevision, selectionSha256, censusSha256 }
  const save = async (phase: string, body: unknown) => {
    const record = JSON.stringify(body, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value, 2) + '\n'
    writeFileSync(join(directory, phase + '.json'), record, { flag: 'wx', mode: 0o600 })
    const sha256 = digest(record)
    await waitForTriggerEvidenceObserver(ackDirectory, phase + '.ack', sha256, 120_000)
    return sha256
  }
  const planSha256 = await save('plan', { provenance, chronology, scope, target, resources, provider, calibrationTarget,
    instructionsSha256,
    plannedAt: new Date().toISOString(),
    open: [{ key: chronology.find(key => key[3] === 'refuse-live-goal-binding-from-another-budget-root'),
      reason: 'Signed Goal attachment binds its own exact source run. No ordinary entry admits a wrong budget root.' }] })
  if (provider.proxyOrigin) {
    await waitForTriggerEvidenceObserver(ackDirectory, 'proxy-ready.json')
    const ready = JSON.parse(readFileSync(join(ackDirectory, 'proxy-ready.json'), 'utf8'))
    assert.deepEqual(ready, { planSha256, baseUrl: provider.proxyOrigin })
  }
  return (phase: string, state: unknown) => save(phase, {
    provenance, planSha256, phase, observedAt: new Date().toISOString(), state,
  })
}
