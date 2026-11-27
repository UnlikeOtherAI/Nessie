import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { copyApiStatic } from './copy-static.mjs'

const apiRoot = fileURLToPath(new URL('../', import.meta.url))
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
const planner = fileURLToPath(new URL('./compile-api-plan.mjs', import.meta.url))
const script = process.argv[1] && resolve(process.argv[1])

function run(args, capture = false) {
  const result = spawnSync(process.execPath, args, {
    cwd: apiRoot, encoding: 'utf8', stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
    ...(capture ? { maxBuffer: 16 * 1024 * 1024 } : {}),
  })
  if (result.error) throw result.error
  if (result.status === 0) return result.stdout
  if (capture) {
    // Keep TypeScript's diagnostics while excluding its file inventory from failed-build logs.
    const isEntry = line => isAbsolute(line) && !line.includes(' error TS') && existsSync(line)
    process.stdout.write(result.stdout.split(/\r?\n/).filter(line => !isEntry(line)).join('\n'))
  }
  throw new Error(`API compiler process failed with ${result.signal ?? result.status}`)
}

function verifyProgram(stdout, expected) {
  const files = new Set(stdout.split(/\r?\n/).filter(isAbsolute).map(file => resolve(file)))
  for (const { source, declaration } of expected) {
    if (!files.has(resolve(declaration ?? source)) || (declaration && files.has(source))) {
      throw new Error('API project did not use the expected source or declaration for ' + source)
    }
  }
}

/** Publish a complete generation and leave the old output recoverable if both moves fail. */
export function publishApiDist(apiDirectory, output, move = renameSync) {
  const dist = resolve(apiDirectory, 'dist')
  const previous = resolve(apiDirectory, '.artifacts', 'api-dist-previous-' + randomUUID())
  try { move(dist, previous) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  try { move(output, dist) }
  catch (error) {
    // Another completed build may have installed its nonempty directory while dist was absent.
    // The filesystem refuses to overwrite that directory, even if it appears just after this check.
    if (existsSync(previous) && !existsSync(dist)) {
      try { move(previous, dist) }
      catch (restore) {
        if (!existsSync(dist)) throw new AggregateError([error, restore], 'Previous API build retained at ' + previous)
      }
    }
    throw error
  }
  rmSync(previous, { recursive: true, force: true })
}
export function compileApi(mode) {
  if (mode !== 'build' && mode !== 'typecheck') throw new Error('Expected build or typecheck')
  const artifacts = resolve(apiRoot, '.artifacts')
  mkdirSync(artifacts, { recursive: true })
  const generation = mkdtempSync(resolve(artifacts, 'api-compile-'))
  try {
    // The planner exits before checking starts. Each project gets a separate compiler heap.
    run([planner, generation, mode])
    run(['--max-old-space-size=5120', tsc, '-p', resolve(generation, 'services.json')])
    const expected = JSON.parse(readFileSync(resolve(generation, 'outputs.json'), 'utf8'))
    const report = run(['--max-old-space-size=5120', tsc, '-p', resolve(generation, 'api.json'), '--listFiles'], true)
    verifyProgram(report, expected)
    if (mode === 'typecheck') return
    const output = resolve(generation, 'dist')
    for (const { compiled } of expected) {
      if (!existsSync(resolve(output, compiled))) throw new Error('Missing API build output ' + compiled)
    }
    copyApiStatic(output)
    publishApiDist(apiRoot, output)
  } finally {
    rmSync(generation, { recursive: true, force: true })
  }
}

if (script === fileURLToPath(import.meta.url)) compileApi(process.argv[2])
