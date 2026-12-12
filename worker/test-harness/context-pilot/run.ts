import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'

// The credential arrives on stdin; it is never a CLI argument, file or report field.
const output = process.argv[2]
if (!output || !isAbsolute(output)) throw new Error('Supply an absolute report path outside the checkout')
const checkout = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const relativeOutput = relative(checkout, output)
if (relativeOutput !== '..' && !relativeOutput.startsWith(`..${sep}`) && !isAbsolute(relativeOutput)) {
  throw new Error('Pilot evidence must survive checkout cleanup; choose a report path outside it')
}
const chunks: Buffer[] = []
for await (const chunk of process.stdin) {
  chunks.push(Buffer.from(chunk))
  if (chunks.reduce((sum, item) => sum + item.length, 0) > 32_768) throw new Error('Pilot input exceeds allowance')
}
const configuration = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { apiKey?: unknown }
if (typeof configuration.apiKey !== 'string' || !configuration.apiKey.trim()) {
  throw new Error('Pilot credential is absent')
}

// Unexpected cloud inference refuses locally. The assigned subscription supplies its own native route.
process.env.NESSIE_MODE = 'local'
process.env.NESSIE_MODEL_PROVIDER = 'openai'
process.env.NESSIE_MODEL_BASE_URL = 'http://127.0.0.1:9/v1'
process.env.NESSIE_MODEL_API_KEY = 'unavailable-outside-assigned-subscription'
process.env.OPENAI_API_KEY = 'unavailable-outside-assigned-subscription'
process.env.NESSIE_MODEL_TEMPERATURE = '0'
process.env.NESSIE_DB_URL = process.env.DATABASE_URL

const { createContextPilot, PILOT_MODEL_LIMITS } = await import('./runner.js')
const { CONTEXT_PILOT_FIXTURES, pilotHash } = await import('./fixtures.js')
const { DEFAULT_CONTEXT_POLICY } = await import('../../src/run/execute/context-policy-store.js')
const signal = AbortSignal.timeout(20 * 60_000)
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const report: {
  version: number; revision: string; startedAt: string; purpose: string;
  accounting: string; rootLimits: typeof PILOT_MODEL_LIMITS; results: unknown[];
  failures: Array<{ model: string; error: string }>; cleanup: Array<{ model: string; completed: boolean }>
} = {
  version: 1, revision, startedAt: new Date().toISOString(),
  purpose: 'Bounded real-runner mechanism probe; not a heldout accuracy benchmark or promotion decision',
  accounting: 'Personal subscription quota tokens; no monetary price or savings is inferred',
  rootLimits: PILOT_MODEL_LIMITS, results: [], failures: [], cleanup: [],
}
const save = async () => {
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
}
await save()
for (const model of ['k3', 'kimi-for-coding'] as const) {
  let pilot: Awaited<ReturnType<typeof createContextPilot>> | undefined
  try {
    signal.throwIfAborted()
    pilot = await createContextPilot({ apiKey: configuration.apiKey, model, signal })
    const fixture = CONTEXT_PILOT_FIXTURES.find(item => item.split === 'heldout')!
    const configurationHash = pilotHash({
      model, provider: 'subscription/kimi', effort: 'high', temperature: 0, revision,
    })
    for (let repeat = 0; repeat < 2; repeat += 1) {
      // Reverse the second pair to expose simple order/cache warm-up effects.
      const modes = repeat === 0 ? ['standard', 'agent_managed'] as const : ['agent_managed', 'standard'] as const
      for (const strategy of modes) {
        signal.throwIfAborted()
        const receipt = await pilot.resetAndRun({ experimentId: pilot.experimentId, rootRunId: pilot.rootRunId,
          fixture, repeat, policy: DEFAULT_CONTEXT_POLICY, configurationHash, strategy })
        const observed = await pilot.inspectTrial({ fixture, runId: receipt.runId })
        report.results.push({ model, strategy, repeat, fixtureId: fixture.id, ...observed })
        await save()
        // Failed real runs remain observations. Do not spend more on a broken product path.
        if (!observed.correct || !observed.sourceReferencesVerified || !observed.originalAssignmentVerified
          || !observed.protocolVerified || !observed.currentAuthorityVerified || !observed.retainedEvidenceVerified
          || (strategy === 'agent_managed' && (!observed.managedEditObserved || !observed.modelRetrievedEvidence))) {
          throw new Error('PilotOutcomeNotVerified')
        }
      }
    }
  } catch (error) {
    report.failures.push({ model, error: error instanceof Error ? error.name + ':'
      + (error.message === 'PilotOutcomeNotVerified'
        ? error.message : 'execution failed; inspect scoped run diagnostics')
      : 'UnknownFailure' })
  } finally {
    if (pilot) {
      try { await pilot.close(); report.cleanup.push({ model, completed: true }) }
      catch { report.cleanup.push({ model, completed: false }) }
    }
    await save()
  }
}
configuration.apiKey = undefined
chunks.forEach(chunk => chunk.fill(0))
console.log(JSON.stringify({ report: output, observations: report.results.length,
  failures: report.failures.length, cleanup: report.cleanup }))
if (report.failures.length || report.cleanup.some(item => !item.completed)) process.exitCode = 1
