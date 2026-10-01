import { runBoundedNodeProof } from '../helpers/bounded-proof-process.js'
import { DEEPCRM_PROVIDER_CASES, DEEPCRM_PROVIDER_CASE_VARIABLE } from '../helpers/deepcrm-provider-cases.js'

/** Fixed complete cohort: no caller-selected case, source replacement, relay reset or skipped authority proof. */
const run = (file: string, selected?: string): Promise<void> => runBoundedNodeProof(
  ['--test', '--test-reporter=tap', '--test-concurrency=1', '--import', 'tsx', file], {
    timeoutMs: 180_000,
    env: { ...process.env, ...(selected ? { [DEEPCRM_PROVIDER_CASE_VARIABLE]: selected } : {}) },
  },
)

try {
  if (process.env[DEEPCRM_PROVIDER_CASE_VARIABLE] !== undefined) {
    throw new Error('The complete DeepCRM task accepts no case selector.')
  }
  await run('test/isolation/deepcrm-descriptor.actual-postgres.test.ts')
  for (const selected of DEEPCRM_PROVIDER_CASES) {
    await run('test/isolation/deepcrm-provider.actual-postgres.test.ts', selected)
  }
  process.stdout.write(`Native descriptor suite and all ${DEEPCRM_PROVIDER_CASES.length} original provider cases passed.\n`)
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message + '\n' : 'The fixed DeepCRM proof was refused.\n')
  process.exitCode = 1
}
