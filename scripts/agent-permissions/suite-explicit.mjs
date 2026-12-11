import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFileSync, constants, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startNode, startTest, waitForFile } from './suite-process.mjs'

const db = 'explicit_resource_evidence_test'
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const script = file => join(import.meta.dirname, file)

export async function explicitLaunches(context, pages) {
  const { database, directory, env, revision, inventory, inventoryDigest } = context
  // Each invocation seeds its own organisation. Both collectors query only its sealed targets.
  if (pages) {
    database.clone(db)
    database.sql(db, 'postgres', `CREATE ROLE admission_observer LOGIN NOINHERIT;
      ALTER ROLE admission_observer SET default_transaction_read_only=on;
      GRANT SELECT ON threads, channels, runs, agent_trigger_deliveries, agent_triggers, messages, tool_calls,
        independent_run_admission_receipts, agent_todos, boards, agent_mailbox_messages TO admission_observer;`)
  }
  const raw = join(directory, 'subject')
  const independent = join(directory, 'observer')
  mkdirSync(independent, { mode: 0o700 })
  const settings = { ...env, DATABASE_URL: database.url(db), NESSIE_DB_URL: database.url(db),
    NESSIE_EXPLICIT_PRODUCT_REVISION: revision, NESSIE_EXPLICIT_CANDIDATE_INVENTORY_SHA256: inventoryDigest,
    NESSIE_EXPLICIT_EVIDENCE: raw, NESSIE_EXPLICIT_OBSERVER_DIR: independent,
    [pages ? 'NESSIE_EXPLICIT_PROSPECTIVE_PAGES' : 'NESSIE_EXPLICIT_HANDOFF']: '1' }
  const collectorEnv = { ...settings, NESSIE_EXPLICIT_OBSERVER_DB_PORT: database.port,
    NESSIE_EXPLICIT_SUITE_CONTAINER: database.container }
  const group = pages ? 'page' : 'handoff'
  const subject = startTest('worker/test-harness/explicit-resource-evidence.test.ts', settings,
    join(directory, 'result.tap'), ['--import', './scripts/agent-permissions/explicit-' + group + '-http-observer.mjs',
      '--import', 'tsx', '--import', './scripts/agent-permissions/observe-worker-page-reader.mjs'])
  const frozenFile = join(independent, 'plan-frozen.json')
  try {
    await waitForFile(join(raw, 'plan-frozen.json'), subject)
    copyFileSync(join(raw, 'plan-frozen.json'), frozenFile, constants.COPYFILE_EXCL)
    const frozen = JSON.parse(readFileSync(frozenFile))
    assert.deepEqual([frozen.productRevision, frozen.sourceRevision], [revision, revision])
    for (const phase of ['calibration', 'final']) {
      await waitForFile(join(raw, phase === 'calibration' ? 'calibration-ready.json' : 'observer-ready.json'), subject)
      const prefix = join(independent, phase + '-sql')
      const inputs = pages ? [raw, frozenFile, inventory, phase, prefix]
        : [raw, frozen.plans['04.08-plan.json'], frozen.plans['04.09-plan.json'], revision, prefix, phase, inventory]
      await startNode([script('capture-explicit-' + group + '-admissions.mjs'), ...inputs],
        collectorEnv, prefix + '.log').done
      const digest = hash(prefix + '.json')
      if (phase === 'calibration') {
        const release = { plans: frozen.plans, productRevision: revision, observerReady: true,
          observerCalibrationSha256: digest, censusPath: inventory, censusSha256: inventoryDigest }
        const temp = join(raw, '.release')
        writeFileSync(temp, JSON.stringify(release) + '\n', { flag: 'wx' })
        linkSync(temp, join(raw, 'qualifying-release.json'))
        unlinkSync(temp)
      } else {
        writeFileSync(join(raw, 'observer-ack'), digest + '\n', { flag: 'wx' })
      }
    }
    await subject.done
  } finally {
    subject.stop()
    await Promise.allSettled([subject.done])
  }
  await startNode([script('normalize-explicit-handoff-score.mjs'), raw, independent, inventory,
    hash(join(raw, 'index.json')), hash(join(raw, 'worker-page-reader.ndjson')),
    hash(join(independent, 'http-actor.ndjson')), hash(join(independent, 'final-sql.json')),
    join(directory, 'normalized'), ...(pages ? ['--explicit-pages'] : [])], settings, join(directory, 'normalize.log'),
  { exitCodes: [0, 2] }).done
}
