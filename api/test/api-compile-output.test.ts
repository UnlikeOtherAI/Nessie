import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import ts from 'typescript'
import { writeApiCompilePlan } from '../scripts/compile-api-plan.mjs'
import { publishApiDist } from '../scripts/compile-api.mjs'

const apiRoot = resolve(import.meta.dirname, '..')

function fixture(t: TestContext) {
  const artifacts = resolve(apiRoot, '.artifacts')
  mkdirSync(artifacts, { recursive: true })
  const path = mkdtempSync(resolve(artifacts, 'api-compiler-test-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('the API compile plans retain the original public output paths and isolate typecheck artifacts', t => {
  const scratch = fixture(t)
  const readConfig = (path: string) => {
    const result = ts.getParsedCommandLineOfConfigFile(path, undefined, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic: error => assert.fail(String(error.messageText)),
    })
    assert.ok(result && result.errors.length === 0)
    return result
  }
  const base = readConfig(resolve(apiRoot, 'tsconfig.build.json'))
  const inventory = new Map<string, string[]>()
  for (const mode of ['build', 'typecheck']) {
    const generation = resolve(scratch, mode)
    mkdirSync(generation)
    writeApiCompilePlan(apiRoot, generation, mode)
    const services = readConfig(resolve(generation, 'services.json'))
    const main = readConfig(resolve(generation, 'api.json'))
    assert.equal(services.options.composite, true)
    assert.equal(services.options.emitDeclarationOnly ?? false, mode === 'typecheck')
    assert.ok(services.options.types?.includes('@fastify/cookie'))
    assert.ok(services.options.types?.includes('@fastify/multipart'))
    assert.equal(main.options.noEmit, mode === 'typecheck')
    assert.equal(main.options.disableSourceOfProjectReferenceRedirect, true)
    assert.equal(resolve(services.options.outDir ?? ''), resolve(generation, 'dist'))
    assert.equal(main.options.outDir, services.options.outDir)
    assert.equal(resolve(services.options.declarationDir ?? ''), resolve(generation, 'declarations'))
    assert.equal(resolve(main.projectReferences?.[0]?.path ?? ''), resolve(generation, 'services.json'))
    assert.deepEqual(new Set(main.fileNames), new Set(base.fileNames))
    const output = JSON.parse(readFileSync(resolve(generation, 'outputs.json'), 'utf8')) as Array<{
      source: string; compiled: string; declaration?: string
    }>
    inventory.set(mode, output.map(file => file.compiled).sort())
    const referenced = output.filter(file => file.declaration).map(file => resolve(file.source))
    const implementation = services.fileNames.filter(file => !file.endsWith('.d.ts')).map(file => resolve(file))
    assert.deepEqual(new Set(referenced), new Set(implementation))
    assert.ok(referenced.includes(resolve(apiRoot, 'src/services/finance-money/exact.ts')))
    assert.ok(referenced.includes(resolve(apiRoot, 'src/contracts/shared.ts')))
    assert.ok(referenced.includes(resolve(apiRoot, 'src/services/executor-assignment-people.ts')))
    assert.ok(!referenced.includes(resolve(apiRoot, 'src/index.ts')))
  }
  assert.deepEqual(inventory.get('build'), inventory.get('typecheck'))
  assert.ok(inventory.get('build')?.includes('index.js'))
})

test('a complete API generation replaces stale files and preserves the previous output if publication fails', t => {
  const root = fixture(t)
  const artifacts = resolve(root, '.artifacts')
  const old = resolve(root, 'dist')
  const newDist = resolve(artifacts, 'stage/dist')
  mkdirSync(old, { recursive: true })
  mkdirSync(newDist, { recursive: true })
  writeFileSync(resolve(old, 'deleted.js'), 'previous')
  writeFileSync(resolve(newDist, 'renamed.js'), 'current')

  publishApiDist(root, newDist)
  assert.equal(readFileSync(resolve(old, 'renamed.js'), 'utf8'), 'current')
  assert.equal(existsSync(resolve(old, 'deleted.js')), false)
  assert.throws(() => publishApiDist(root, newDist), { code: 'ENOENT' })
  assert.equal(readFileSync(resolve(old, 'renamed.js'), 'utf8'), 'current')

  // A process can stop after moving the former output aside but before installing its generation.
  const interrupted = resolve(artifacts, 'api-dist-previous-interrupted')
  renameSync(old, interrupted)
  mkdirSync(newDist)
  writeFileSync(resolve(newDist, 'after-retry.js'), 'verified')
  publishApiDist(root, newDist)
  assert.equal(readFileSync(resolve(old, 'after-retry.js'), 'utf8'), 'verified')
  assert.equal(readFileSync(resolve(interrupted, 'renamed.js'), 'utf8'), 'current')
})

test('the losing API publisher leaves the concurrently installed output and its own backup intact', t => {
  const root = fixture(t)
  const artifacts = resolve(root, '.artifacts')
  const dist = resolve(root, 'dist')
  const incoming = resolve(artifacts, 'stage/dist')
  mkdirSync(dist, { recursive: true })
  mkdirSync(incoming, { recursive: true })
  writeFileSync(resolve(dist, 'former.js'), 'former')
  writeFileSync(resolve(incoming, 'loser.js'), 'loser')

  const move = (from: string, to: string) => {
    if (from === incoming) {
      mkdirSync(dist)
      writeFileSync(resolve(dist, 'winner.js'), 'winner')
    }
    renameSync(from, to)
  }

  assert.throws(() => publishApiDist(root, incoming, move), (error: NodeJS.ErrnoException) => {
    assert.ok(['ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES'].includes(error.code ?? ''), String(error))
    return true
  })
  assert.equal(readFileSync(resolve(dist, 'winner.js'), 'utf8'), 'winner')
  assert.equal(existsSync(resolve(dist, 'loser.js')), false)
  const backup = readdirSync(artifacts).find(name => name.startsWith('api-dist-previous-'))
  assert.ok(backup)
  assert.equal(readFileSync(resolve(artifacts, backup, 'former.js'), 'utf8'), 'former')
})
