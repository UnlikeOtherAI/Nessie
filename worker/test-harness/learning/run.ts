// `pnpm --filter @nessie/worker eval:learning -- --fixture NF-01 --arm B0,B3,B5 --repeats 3 --output <dir>`
//
//   --fixture  NF ids, comma-separated            --arm      arm ids (arms.ts), comma-separated
//   --repeats  independent organisations per arm   --mode     mock (default) | live
//   --model    live: the agent's model name        --output   results directory, outside any worktree
//   --api-url  a running API for verifier outcomes and Forget (needs NESSIE_LEARNING_API_TOKEN)
//   --keep     leave the seeded organisations in place for inspection
//
// Mock mode replays everything against the scripted model in this process.
// Live mode is two processes: `--phase prepare` replays the episodes with the
// scripted model (worker modules fix their model at import), then
// `--phase evaluate` consolidates and runs the held-out tasks on the real
// route. Live mode refuses to start without NESSIE_LEARNING_SPEND_CAP, the
// owner's per-invocation cap in the ledger's currency, and stops once the
// recorded estimated cost reaches it. Never invoked by CI.
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  fixture: { type: 'string', default: 'NF-01' },
  arm: { type: 'string', default: 'B0,B3,B5' },
  repeats: { type: 'string', default: '1' },
  model: { type: 'string', default: 'mock-model' },
  mode: { type: 'string', default: 'mock' },
  output: { type: 'string' },
  'api-url': { type: 'string' },
  keep: { type: 'boolean', default: false },
  phase: { type: 'string', default: 'all' },
  plan: { type: 'string' },
} })

const fail = (message: string): never => {
  console.error(`[eval:learning] ${message}`)
  process.exit(2)
}

const output = values.output ? resolve(values.output) : fail('--output <directory> is required')
const repoRoot = resolve(import.meta.dirname, '../../..')
const inside = relative(repoRoot, output)
if (!inside.startsWith('..') && !isAbsolute(inside)) fail(`--output must be outside the checkout (${repoRoot})`)
if (!process.env['DATABASE_URL']) fail('DATABASE_URL must name a dedicated, migrated database')
const mode = values.mode === 'live' ? 'live' : values.mode === 'mock' ? 'mock' : fail(`unknown --mode ${values.mode}`)
const spendCap = mode === 'live'
  ? Number(process.env['NESSIE_LEARNING_SPEND_CAP'] ?? fail('live mode needs NESSIE_LEARNING_SPEND_CAP (owner decision 4)'))
  : Number.POSITIVE_INFINITY

/** Live mode, parent: prepare with the scripted model, then evaluate on the real route, in two processes. */
const runLive = (): void => {
  const plan = join(output, 'plan.json')
  const child = (phase: string, env: NodeJS.ProcessEnv) => {
    const args = [...process.execArgv, import.meta.filename, ...process.argv.slice(2).filter((arg) => !arg.startsWith('--phase')),
      `--phase=${phase}`, `--plan=${plan}`]
    const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' })
    if (result.status !== 0) fail(`${phase} phase exited ${result.status}`)
  }
  child('prepare', { ...process.env })
  child('evaluate', { ...process.env })
}

const main = async (): Promise<void> => {
  if (mode === 'live' && values.phase === 'all') return runLive()
  const scripted = mode === 'mock' || values.phase === 'prepare'
  const { startMockModel } = await import('./mock-model.js')
  const model = scripted ? await startMockModel() : null
  if (model) {
    process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
    process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
    process.env['OPENAI_API_KEY'] = 'mock-token'
    process.env['NESSIE_MODEL_BASE_URL'] = model.url
    process.env['NESSIE_DB_URL'] ??= process.env['DATABASE_URL']
  }
  const { parseArms } = await import('./arms.js')
  const { fixtureById } = await import('./fixtures/index.js')
  const { startLearningHarness } = await import('./harness.js')
  const { hashOf, openResultSink, writeSummary } = await import('./report.js')
  const { privateFixtureMaterial } = await import('./verify.js')
  const { learningApiFromEnv } = await import('./api-client.js')

  const fixtures = (values.fixture ?? '').split(',').map((id) => fixtureById(id.trim()))
  const arms = parseArms(values.arm ?? '')
  const repeats = Math.max(1, Number(values.repeats))
  const harness = await startLearningHarness({ mode, model,
    ...(mode === 'live' ? { agentModel: { provider: process.env['NESSIE_MODEL_PROVIDER'] ?? 'openai',
      model: values.model ?? '' } } : {}) })
  const experimentId = `learning-${new Date().toISOString().replace(/[:.]/g, '-')}`
  try {
    if (values.phase === 'prepare') {
      const prepared = []
      for (const fixture of fixtures) for (const arm of arms) for (let repeat = 1; repeat <= repeats; repeat += 1) {
        prepared.push(await harness.prepare(fixture, arm, repeat))
      }
      writeFileSync(values.plan ?? fail('--plan is required'), JSON.stringify(prepared), 'utf8')
      return
    }
    const sink = await openResultSink(output)
    const records = []
    const plan = values.phase === 'evaluate'
      ? JSON.parse(readFileSync(values.plan ?? fail('--plan is required'), 'utf8')) as Awaited<ReturnType<typeof harness.prepare>>[]
      : null
    let spent = 0
    const api = learningApiFromEnv(values['api-url'] ?? null)
    for (const fixture of fixtures) for (const arm of arms) for (let repeat = 1; repeat <= repeats; repeat += 1) {
      if (spent >= spendCap) fail(`spend cap ${spendCap} reached after ${records.length} records`)
      const prepared = plan?.find((row) => row.fixtureId === fixture.id && row.armId === arm.id && row.repeat === repeat)
        ?? await harness.prepare(fixture, arm, repeat)
      try {
        const armRecords = await harness.evaluate(fixture, arm, prepared, { experimentId,
          modelLabel: values.model ?? '', api })
        for (const record of armRecords) {
          await sink.write(record)
          records.push(record)
        }
        // Each record carries its organisation's running total; the last is the whole arm's spend.
        spent += Math.max(0, ...armRecords.map((record) => record.cost_ledger.estimatedCost ?? 0))
      } finally {
        if (!values.keep) await harness.cleanup(prepared)
      }
    }
    const git = (args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
    const workerPackage = JSON.parse(readFileSync(join(repoRoot, 'worker/package.json'), 'utf8')) as {
      dependencies?: Record<string, string> }
    await writeSummary(output, {
      experiment_id: experimentId, date: new Date().toISOString(), mode, model: values.model,
      reasoningEffort: 'agent default', nessieSha: git(['rev-parse', 'HEAD']),
      deepAgentPin: workerPackage.dependencies?.['@deep/agent'] ?? null, remember: 'offline (no Remember connection)',
      split: 'common history; held-out tasks per evals.md', repeats, arms: arms.map((arm) => arm.id),
      fixtureHashes: Object.fromEntries(fixtures.map((fixture) => [fixture.id,
        { public: hashOf(fixture), private: hashOf(privateFixtureMaterial(fixture)) }])),
      spendCap: Number.isFinite(spendCap) ? spendCap : null,
    }, records)
    console.log(`[eval:learning] ${records.length} records in ${output}`)
  } finally {
    await harness.stop()
    await model?.close()
  }
}

await main()
