import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import test from 'node:test'

const docker = args => {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 120_000, windowsHide: true })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return result.stdout.trim()
}

function assertNoSentinel(path, sentinel) {
  let bytes = readFileSync(path)
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes)
  assert.equal(bytes.includes(Buffer.from(sentinel)), false, `Secret sentinel leaked into ${path}`)
}

for (const gateway of [false, true]) test(`Docker excludes host secrets from ${gateway ? 'gateway' : 'root'} context, layers and final filesystem`, {
  skip: process.env.NESSIE_DOCKER_CONTEXT_TEST !== '1', timeout: 180_000,
}, t => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-context-'))
  const archiveDirectory = mkdtempSync(join(tmpdir(), 'nessie-context-archive-'))
  const tag = 'nessie-secret-context:' + randomUUID()
  let container
  t.after(() => {
    if (container) docker(['rm', container])
    docker(['image', 'rm', tag])
    rmSync(directory, { recursive: true, force: true })
    rmSync(archiveDirectory, { recursive: true, force: true })
  })
  const sentinel = 'SYNTHETIC_SECRET_' + randomUUID()
  const put = (name, value) => {
    const path = join(directory, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, value)
  }
  for (const name of ['.env', '.env.local', 'infrastructure/compose/.env', 'infrastructure/compose/.env.infisical',
    'infrastructure/compose/.env.tmp.failure', 'gateway/.env', 'gateway/.env.backup', 'packages/push/.env.production',
    'gateway/nested/.env.local', 'gateway/.ssh/id_ed25519', 'gateway/.azure/token', 'gateway/private.pem', 'gateway/cert.pfx']) put(name, sentinel)
  put('packages/push/.env.example', 'INTENTIONAL_EXAMPLE')
  put('packages/push/.env.prod.example', 'INTENTIONAL_PROD_EXAMPLE')
  put('worker/test/fixtures/documents/sample.key', 'INTENTIONAL_KEYNOTE_FIXTURE')
  put('packages/push/source.txt', 'INTENTIONAL_SOURCE')
  put('Dockerfile', 'FROM scratch\nCOPY . /context/\n')
  const policy = gateway ? 'infrastructure/docker/Dockerfile.gateway.dockerignore' : '.dockerignore'
  cpSync(resolve(policy), join(directory, gateway ? 'Dockerfile.dockerignore' : '.dockerignore'))
  // The same root-context COPY operation used by the manual Compose backend
  // build, isolated from package installation and real credentials.
  docker(['build', '--no-cache', '-t', tag, directory])
  const saved = join(archiveDirectory, 'image.tar')
  docker(['save', '-o', saved, tag])
  const unpacked = join(archiveDirectory, 'saved')
  mkdirSync(unpacked)
  const unpack = spawnSync('tar', ['-xf', saved, '-C', unpacked], { encoding: 'utf8' })
  assert.equal(unpack.status, 0, unpack.stderr)
  for (const path of readdirSync(unpacked, { recursive: true, withFileTypes: true })) {
    if (path.isFile()) assertNoSentinel(join(path.parentPath, path.name), sentinel)
  }
  container = docker(['create', tag, '/never-started'])
  const exported = join(archiveDirectory, 'filesystem.tar')
  docker(['export', '-o', exported, container])
  assertNoSentinel(exported, sentinel)
  const contents = readFileSync(exported)
  assert.ok(contents.includes(Buffer.from('INTENTIONAL_EXAMPLE')))
  assert.ok(contents.includes(Buffer.from('INTENTIONAL_PROD_EXAMPLE')))
  assert.ok(contents.includes(Buffer.from('INTENTIONAL_SOURCE')))
  if (!gateway) assert.ok(contents.includes(Buffer.from('INTENTIONAL_KEYNOTE_FIXTURE')))
})
