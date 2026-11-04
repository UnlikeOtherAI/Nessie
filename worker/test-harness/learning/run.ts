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
// route. Live mode requires --local-only and loopback inference endpoints.
// Paid inference is disabled. Never invoked by CI.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const cliArgs = process.argv.slice(2).filter(arg => arg !== '--')
const { values } = parseArgs({ args: cliArgs, options: {
  'local-only': { type: 'boolean', default: false },
  retrieval: { type: 'string', default: 'hybrid' },
  'context-window': { type: 'string' },
  variant: { type: 'string' },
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

// Product configuration also reads CLI flags; experiment flags belong only to this runner.
process.argv = process.argv.slice(0, 2)

const fail = (message: string): never => {
  console.error(`[eval:learning] ${message}`)
  process.exit(2)
}

const output = values.output ? resolve(values.output) : fail('--output <directory> is required')
const repoRoot = resolve(import.meta.dirname, '../../..')
const inside = relative(repoRoot, output)
if (!inside.startsWith('..') && !isAbsolute(inside)) fail(`--output must be outside the checkout (${repoRoot})`)
if (existsSync(join(output, 'results.jsonl'))) fail('This output already contains results; choose a new directory.')
if (values.phase === 'all' && existsSync(join(output, 'plan.json'))) fail('This output already contains a plan; choose a new directory.')
if (!process.env['DATABASE_URL']) fail('DATABASE_URL must name a dedicated, migrated database')
const mode = values.mode === 'live' ? 'live' : values.mode === 'mock' ? 'mock' : fail(`unknown --mode ${values.mode}`)
if (mode === 'live') {
  if (!values['local-only']) fail('Use --local-only with an existing local model; paid evaluation is disabled.')
  for (const name of values.retrieval === 'lexical' ? ['NESSIE_MODEL_BASE_URL']
    : ['NESSIE_MODEL_BASE_URL', 'NESSIE_EMBEDDING_BASE_URL']) {
    const url = new URL(process.env[name] ?? fail(`${name} must identify the local inference service`))
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) fail(`${name} must use loopback in --local-only mode`)
  }
  // Ignore installed cloud profiles and inherited paid keys in this experiment process.
  const configPath = join(output, 'local-only.config.json')
  mkdirSync(output, { recursive: true })
  writeFileSync(configPath, '{}', 'utf8')
  process.env['NESSIE_CONFIG_PATH'] = configPath
  for (const key of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
    'NESSIE_MODEL_SERVICE_ID', 'NESSIE_EMBEDDING_SERVICE_ID']) delete process.env[key]
  Object.assign(process.env, { NESSIE_MODE: 'local', NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_BACKENDS: '',
    NESSIE_MODEL_API_KEY: 'local-eval-only', OPENAI_API_KEY: 'local-eval-only',
    NESSIE_EMBEDDING_PROVIDER: 'openai', NESSIE_EMBEDDING_API_KEY: 'local-eval-only' })
  process.env['NESSIE_MODEL_NAME'] = values.model
}
if (!['lexical', 'hybrid'].includes(values.retrieval ?? '')) fail('--retrieval must be lexical or hybrid')
mkdirSync(output, { recursive: true })

/** Live mode, parent: prepare with the scripted model, then evaluate on the real route, in two processes. */
const runLive = (): void => {
  const plan = join(output, 'plan.json')
  const child = (phase: string, env: NodeJS.ProcessEnv) => {
    const canonical = Object.entries(values).flatMap(([key, value]) => key === 'phase' || key === 'plan' ? []
      : typeof value === 'string' ? [`--${key}=${value}`] : value === true ? [`--${key}`] : [])
    const args = [...process.execArgv, import.meta.filename, ...canonical,
      `--phase=${phase}`, `--plan=${plan}`]
    const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' })
    if (result.status !== 0) fail(`${phase} phase exited ${result.status}`)
  }
  child('prepare', { ...process.env })
  child('evaluate', { ...process.env })
}

const main = async (): Promise<void> => {
  if (mode === 'live' && values.phase === 'all') return runLive()
  const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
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
  const { openResultSink, writeSummary } = await import('./report.js')
  const { buildManifest } = await import('./manifest.js')
  const { learningApiFromEnv } = await import('./api-client.js')

  const { confirmationFixture } = await import('./confirmation.js')
  const fixtures = (values.fixture ?? '').split(',').map((id) => {
    const base = fixtureById(id.trim())
    return values.variant ? confirmationFixture(base, Number(values.variant)) : base
  })
  const arms = parseArms(values.arm ?? '')
  const repeats = Number(values.repeats)
  if (!Number.isSafeInteger(repeats) || repeats < 1) fail('--repeats must be a positive integer')
  const contextWindowTokens = values['context-window'] ? Number(values['context-window']) : undefined
  if (contextWindowTokens !== undefined && (!Number.isSafeInteger(contextWindowTokens) || contextWindowTokens < 4096)) {
    fail('--context-window must be the observed serving capacity (an integer of at least 4096).')
  }
  const harness = await startLearningHarness({ mode, model, ...(contextWindowTokens ? { contextWindowTokens } : {}), lexicalOnly: values.retrieval === 'lexical',
    ...(mode === 'live' ? { agentModel: { provider: process.env['NESSIE_MODEL_PROVIDER'] ?? 'openai',
      model: values.model ?? '' } } : {}) })
  const experimentId = `learning-${new Date().toISOString().replace(/[:.]/g, '-')}`
  let summary: { manifest: ReturnType<typeof buildManifest>; records: Awaited<ReturnType<typeof harness.evaluate>>;
    expected: number } | null = null
  let complete = false
  try {
    if (values.phase === 'prepare') {
      const prepared: Awaited<ReturnType<typeof harness.prepare>>[] = []
      for (const fixture of fixtures) for (const arm of arms) for (let repeat = 1; repeat <= repeats; repeat += 1) {
        if (fixture.onlyArms && !fixture.onlyArms.includes(arm.id)) continue
        for (const task of fixture.heldOut) prepared.push(await harness.prepare(fixture, arm, repeat, task.id))
      }
      writeFileSync(values.plan ?? fail('--plan is required'), JSON.stringify(prepared), 'utf8')
      return
    }
    const sink = await openResultSink(output)
    const records: Awaited<ReturnType<typeof harness.evaluate>> = []
    const plan = values.phase === 'evaluate'
      ? JSON.parse(readFileSync(values.plan ?? fail('--plan is required'), 'utf8')) as Awaited<ReturnType<typeof harness.prepare>>[]
      : null
    const api = learningApiFromEnv(values['api-url'] ?? null)
    summary = { manifest: buildManifest({ repoRoot, sourceRevision, experimentId, mode, model: values.model ?? '', fixtures,
      arms, repeats, retrieval: values.retrieval as 'hybrid' | 'lexical' }), records,
      expected: fixtures.reduce((sum, fixture) => sum + fixture.heldOut.length * repeats
        * arms.filter(arm => !fixture.onlyArms || fixture.onlyArms.includes(arm.id)).length, 0) }
    await writeSummary(output, summary.manifest, records)
    writeFileSync(join(output, 'completion.json'), JSON.stringify({ status: 'running', expected: summary.expected, written: 0 }))
    for (const fixture of fixtures) for (const arm of arms) for (let repeat = 1; repeat <= repeats; repeat += 1) {
      if (fixture.onlyArms && !fixture.onlyArms.includes(arm.id)) continue
      for (const task of fixture.heldOut) {
      const prepared = plan?.find((row) =>
        row.fixtureId === fixture.id && row.armId === arm.id && row.repeat === repeat && row.taskId === task.id)
        ?? await harness.prepare(fixture, arm, repeat, task.id)
      try {
        const armRecords = await harness.evaluate(fixture, arm, prepared, { experimentId,
          modelLabel: values.model ?? '', api })
        for (const record of armRecords) {
          await sink.write(record)
          records.push(record)
        }
      } finally {
        if (!values.keep) await harness.cleanup(prepared)
      }
      }
    }
    complete = records.length === summary.expected
    console.log(`[eval:learning] ${records.length} records in ${output}`)
  } finally {
    if (summary) {
      writeFileSync(join(output, 'acquisition.json'), JSON.stringify(harness.acquisitionEvidence(), null, 2))
      await writeSummary(output, summary.manifest, summary.records)
      writeFileSync(join(output, 'completion.json'), JSON.stringify({
        status: complete ? 'complete' : 'incomplete', expected: summary.expected, written: summary.records.length }))
    }
    await harness.stop()
    await model?.close()
  }
}

await main()
