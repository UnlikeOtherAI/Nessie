import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'

type CaseKey = readonly [entry: string, transport: string, principalMode: string,
  operation: string, stage: string, audience: string]
type Arm = { principal: string; target: string; grantRevision: string }
const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience'] as const

export const createOutputEvidence = () => {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const build = git('rev-parse', 'HEAD')
  assert.match(build, /^[a-f0-9]{40}$/u)
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '', 'Commit the evaluated candidate first')
  const observerDir = process.env.NESSIE_OUTPUT_OBSERVER_DIR
  const directory = observerDir ? resolve(observerDir)
    : join(git('rev-parse', '--show-toplevel'), '.artifacts', `output-permissions-${randomUUID()}`)
  mkdirSync(directory)
  const files: { file: string; sha256: string }[] = []
  const plans: Record<string, unknown>[] = []
  const save = (file: string, payload: unknown) => {
    const bytes = JSON.stringify(payload, null, 2) + '\n'
    writeFileSync(join(directory, file), bytes, { flag: 'wx' })
    const receipt = { file, sha256: createHash('sha256').update(bytes).digest('hex') }
    files.push(receipt)
    return receipt
  }
  return {
    directory,
    async checkpoint(phase: string, scope: object) {
      const receipt = save(phase + '.json', { build, phase, scope })
      if (observerDir) await waitForTriggerEvidenceObserver(process.env.NESSIE_OUTPUT_ACK_DIR ?? directory,
        phase + '.ack', receipt.sha256)
    },
    freeze(key: CaseKey, fixture: { team: string; fixtureRevision: string; taskScope: string;
      allow: Arm; deny: Arm; apiComparator: string; census: 'frozen' | 'supplemental' }) {
      const makeArm = (arm: Arm) => ({ ...arm, attempts: { api: randomUUID(), worker: randomUUID() } })
      const frozen = { ...Object.fromEntries(axes.map((axis, index) => [axis, key[index]])), ...fixture, build,
        allow: makeArm(fixture.allow), deny: makeArm(fixture.deny) }
      const basename = key[0] + '-' + key[3]
      const plan = save(basename + '-plan.json', frozen)
      if (fixture.census === 'frozen') plans.push(frozen)
      return {
        arm: (side: 'allow' | 'deny') => frozen[side],
        capture(observer: string, bytes: unknown) {
          return save(basename + '-' + observer + '.json', { build, plan, observer, bytes })
        },
      }
    },
    finish() {
      save('prepared-register.json', { build, cases: plans })
      return save('index.json', { sourceRevision: build, files: files.slice() })
    },
  }
}
