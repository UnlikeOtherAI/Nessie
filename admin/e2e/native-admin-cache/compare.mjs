import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const output = resolve(process.env.NATIVE_ADMIN_CACHE_EVIDENCE)
const harnessRevision = execFileSync('git', ['rev-parse', 'HEAD']).toString().trim()
const phases = {
  baseline: { directory: resolve(process.env.NATIVE_ADMIN_CACHE_BASELINE_DIST),
    revision: 'f327e99fb8d2f7dc1b916f19413ac15de94970fd' },
  final: { directory: resolve(process.env.NATIVE_ADMIN_CACHE_DIST),
    revision: process.env.NATIVE_ADMIN_CACHE_REVISION ?? harnessRevision },
}
const report = { harnessRevision, cold: {}, pairs: [] }
await mkdir(output, { recursive: true })
const sample = async (phase, prime) => {
  const directory = resolve(output, phase)
  execFileSync(process.execPath, [fileURLToPath(new URL('./measure.mjs', import.meta.url))], {
    stdio: 'inherit', env: { ...process.env, NATIVE_ADMIN_CACHE_DIST: phases[phase].directory,
      NATIVE_ADMIN_CACHE_EVIDENCE: directory, NATIVE_ADMIN_CACHE_REVISION: phases[phase].revision,
      NATIVE_ADMIN_CACHE_HARNESS_REVISION: harnessRevision,
      NATIVE_ADMIN_CACHE_RUNS: prime ? '0' : '1', NATIVE_ADMIN_CACHE_PRIMED: prime ? '0' : '1' },
  })
  return JSON.parse(await readFile(resolve(directory, 'measurements.json'), 'utf8'))
}
for (const phase of Object.keys(phases)) report.cold[phase] = await sample(phase, true)
for (let pair = 1; pair <= 10; pair++) {
  // Alternate order so process-launch and host-load drift affect both builds.
  const order = pair % 2 ? ['baseline', 'final'] : ['final', 'baseline']
  const samples = {}
  for (const phase of order) samples[phase] = await sample(phase, false)
  report.pairs.push({ pair, order, samples })
  await writeFile(resolve(output, 'comparison.json'), JSON.stringify(report, null, 2))
}
