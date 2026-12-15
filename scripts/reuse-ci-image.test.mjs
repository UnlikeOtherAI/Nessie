import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  inspectTrustedPath, parseLinuxIdMap, resolveExpectedOwnerIds, reuseForgejoImage, reuseImage,
  TRUSTED_PROVENANCE, TRUSTED_REF, TRUSTED_SCHEMA,
} from './reuse-ci-image.mjs'

const options = { name: 'app', sha: 'a'.repeat(40), base: 'b'.repeat(40), runId: '123',
  repository: 'UnlikeOtherAI/Nessie', archive: '/tmp/current-image.tar' }
const artifact = { name: 'production-image-app', expired: false }

function makeForgejoRun(id, commitSha, overrides = {}) {
  return {
    id, status: 'success', event: 'push', trigger_event: 'push', prettyref: 'main',
    workflow_id: 'publish-images.yml', repository: { full_name: 'UnlikeOtherAI/Nessie' },
    is_fork_pull_request: false, need_approval: false, commit_sha: commitSha,
    created: '2026-12-15T10:00:00Z', stopped: '2026-12-15T10:15:00Z', ...overrides,
  }
}

function stagePublisherEntry(cacheDir, {
  name, sha, runId, payload, now = Date.parse('2026-12-15T12:00:00Z'), retentionHours = 48, metaOverrides = {},
}) {
  const dir = join(cacheDir, name)
  mkdirSync(dir, { recursive: true })
  const key = `${runId}-${sha}`
  const tarPath = join(dir, `${key}.tar`)
  const metaPath = join(dir, `${key}.json`)
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  writeFileSync(tarPath, buf)
  const meta = {
    schema: TRUSTED_SCHEMA, provenance: TRUSTED_PROVENANCE, repository: 'UnlikeOtherAI/Nessie',
    workflow: 'publish-images.yml', ref: TRUSTED_REF, name, sha, runId: String(runId),
    savedAt: new Date(now).toISOString(), expiresAt: new Date(now + retentionHours * 3_600_000).toISOString(),
    size: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), ...metaOverrides,
  }
  writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  if (process.platform !== 'win32') {
    chmodSync(cacheDir, 0o755); chmodSync(dir, 0o755); chmodSync(tarPath, 0o644); chmodSync(metaPath, 0o644)
  }
  return { dir, tarPath, metaPath, meta }
}

function testTrustOptions(cacheDir) {
  const st = lstatSync(cacheDir)
  return {
    expectedOwner: process.platform === 'win32' ? { uid: null, gid: null } : { uid: st.uid, gid: st.gid },
    checkWritable: () => false,
  }
}

test('unchanged image comes from the baseline artifact and only revision metadata changes', () => {
  const commands = []
  assert.equal(reuseImage(options, {
    gh: (args) => { commands.push(['gh', ...args]); return JSON.stringify({ artifacts: [artifact] }) },
    docker: (args, input) => {
      commands.push(['docker', ...args, ...(input ? [input] : [])])
      return JSON.stringify([{ Config: { Labels: { 'org.opencontainers.image.revision': options.base } } }])
    },
  }), true)
  assert.ok(commands[1].includes('123'))
  assert.deepEqual(commands[3], ['docker', 'image', 'inspect', `nessie-ci-app:${options.base}`])
  assert.deepEqual(commands[4], ['docker', 'build', '--pull=false', '--tag', `nessie-ci-app:${options.sha}`, '-',
    `FROM nessie-ci-app:${options.base}\nLABEL org.opencontainers.image.revision=${options.sha}\n`])
  assert.deepEqual(commands[5], ['docker', 'save', '--output', options.archive, `nessie-ci-app:${options.sha}`])
})

test('missing or expired baseline artifacts request a fresh build', () => {
  for (const artifacts of [[], [{ ...artifact, expired: true }]]) {
    assert.equal(reuseImage(options, {
      gh: () => JSON.stringify({ artifacts }), docker: () => assert.fail('must not load an unavailable artifact'),
    }), false)
  }
})

test('mismatched image revision fails closed rather than saving or rebuilding', () => {
  const commands = []
  assert.throws(() => reuseImage(options, {
    gh: () => JSON.stringify({ artifacts: [artifact] }),
    docker: (args) => { commands.push(args[0]); return JSON.stringify([{ Config: { Labels: {} } }]) },
  }), /verified baseline/)
  assert.deepEqual(commands, ['load', 'image'])
})

test('invalid identity cannot reach GitHub or Docker', () => {
  for (const change of [{ name: 'unknown' }, { base: 'main' }, { sha: '' }, { runId: 'x' }]) {
    assert.throws(() => reuseImage({ ...options, ...change }, {
      gh: () => assert.fail(), docker: () => assert.fail(),
    }), /Invalid unchanged image identity/)
  }
})

test('Linux UID/GID map resolution distinguishes rootful host root from rootless overflowuid', () => {
  assert.equal(parseLinuxIdMap('         0          0 4294967295\n', 0), 0)
  assert.equal(parseLinuxIdMap('         0       1000          1\n         1     100000      65536\n', 0), null)
  assert.equal(parseLinuxIdMap('     10000          0          1\n', 0), 10000)
  assert.deepEqual(resolveExpectedOwnerIds({
    platform: 'linux', readProc: (p) => (p.endsWith('id_map') ? '0 0 4294967295\n' : '65534\n'),
  }), { uid: 0, gid: 0 })
  assert.deepEqual(resolveExpectedOwnerIds({
    platform: 'linux',
    readProc: (p) => (p.endsWith('id_map') ? '0 1000 1\n1 100000 65536\n' : '65534\n'),
  }), { uid: 65534, gid: 65534 })
})

test('Forgejo reuse reads publisher-staged verified archive, verifies Forgejo API, relabels, and chains', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-forgejo-reuse-'))
  const cacheDir = join(root, 'verified-production-images')
  const archiveB = join(root, 'image-b.tar')
  const archiveC = join(root, 'image-c.tar')
  const [shaA, shaB, shaC] = ['1'.repeat(40), '2'.repeat(40), '3'.repeat(40)]
  const now = Date.parse('2026-12-15T12:00:00Z')
  const runsById = {
    2990: makeForgejoRun(2990, shaA),
    3000: makeForgejoRun(3000, shaB, { created: '2026-12-15T11:00:00Z', stopped: '2026-12-15T11:05:00Z' }),
  }
  const fetchImpl = async (url, init) => {
    assert.equal(init.headers.Authorization, 'token build1-token')
    const run = runsById[url.split('/').pop()]
    return run ? { ok: true, status: 200, json: async () => run }
      : { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) }
  }
  try {
    const stagedA = stagePublisherEntry(cacheDir, { name: 'web', sha: shaA, runId: '2990', payload: 'bytes-A', now })
    const trust = testTrustOptions(cacheDir)
    const commands = []
    const reusedB = await reuseForgejoImage({
      name: 'web', sha: shaB, base: shaA, runId: '2990', repository: 'UnlikeOtherAI/Nessie', archive: archiveB,
      cacheDir, apiBase: 'https://build1.unlikeotherai.com/api/v1', token: 'build1-token', now,
    }, {
      ...trust, fetchImpl, log: () => {},
      docker: (args, input) => {
        commands.push([args, input])
        if (args[0] === 'save') writeFileSync(archiveB, 'relabelled-bytes-B')
        return JSON.stringify([{ Config: { Labels: { 'org.opencontainers.image.revision': shaA } } }])
      },
    })
    assert.equal(reusedB, true)
    assert.deepEqual(commands[0][0], ['load', '--input', stagedA.tarPath])
    assert.deepEqual(commands[1][0], ['image', 'inspect', `nessie-ci-web:${shaA}`])
    assert.deepEqual(commands[2], [
      ['build', '--pull=false', '--tag', `nessie-ci-web:${shaB}`, '-'],
      `FROM nessie-ci-web:${shaA}\nLABEL org.opencontainers.image.revision=${shaB}\n`,
    ])
    assert.deepEqual(commands[3][0], ['save', '--output', archiveB, `nessie-ci-web:${shaB}`])

    stagePublisherEntry(cacheDir, {
      name: 'web', sha: shaB, runId: '3000', payload: 'relabelled-bytes-B', now: now + 60_000,
    })
    const reusedC = await reuseForgejoImage({
      name: 'web', sha: shaC, base: shaB, runId: '3000', repository: 'UnlikeOtherAI/Nessie', archive: archiveC,
      cacheDir, apiBase: 'https://build1.unlikeotherai.com/api/v1', token: 'build1-token', now: now + 120_000,
    }, {
      ...trust, fetchImpl, log: () => {},
      docker: (args) => {
        if (args[0] === 'save') writeFileSync(archiveC, 'relabelled-bytes-C')
        return JSON.stringify([{ Config: { Labels: { 'org.opencontainers.image.revision': shaB } } }])
      },
    })
    assert.equal(reusedC, true)
    assert.equal(existsSync(archiveC), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Forgejo reuse refuses writable, unowned, symlinked, or bad-provenance caches and falls back to rebuild', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-forgejo-boundary-'))
  const cacheDir = join(root, 'verified-production-images')
  const [base, sha, now] = ['b'.repeat(40), 'a'.repeat(40), Date.parse('2026-12-15T12:00:00Z')]
  const trustedRun = makeForgejoRun(2990, base)
  const common = {
    name: 'app', sha, base, runId: '2990', repository: 'UnlikeOtherAI/Nessie', archive: join(root, 'out.tar'),
    cacheDir, apiBase: 'https://build1.unlikeotherai.com/api/v1', token: 'tok', now,
  }
  const neverDocker = () => assert.fail('must not invoke Docker when cache is absent or untrusted')
  const okFetch = async () => ({ ok: true, status: 200, json: async () => trustedRun })
  const neverFetch = async () => assert.fail('must reject before calling Forgejo API')

  try {
    assert.equal(await reuseForgejoImage(common, { docker: neverDocker, fetchImpl: neverFetch, log: () => {} }), false)

    const staged = stagePublisherEntry(cacheDir, { name: 'app', sha: base, runId: '2990', payload: 'good-tar-payload', now })
    const trust = testTrustOptions(cacheDir)

    // Writable cache path is refused using real checkWritable on the writable temp dir.
    assert.equal(await reuseForgejoImage(common, {
      expectedOwner: trust.expectedOwner, docker: neverDocker, fetchImpl: neverFetch, log: () => {},
    }), false)

    if (process.platform !== 'win32') {
      const currentUid = lstatSync(cacheDir).uid
      assert.equal(await reuseForgejoImage(common, {
        expectedOwner: { uid: currentUid === 65534 ? 0 : 65534, gid: trust.expectedOwner.gid },
        checkWritable: () => false, docker: neverDocker, fetchImpl: neverFetch, log: () => {},
      }), false)

      chmodSync(staged.dir, 0o1777)
      assert.equal(await reuseForgejoImage(common, { ...trust, docker: neverDocker, fetchImpl: neverFetch, log: () => {} }), false)
      chmodSync(staged.dir, 0o755)

      chmodSync(staged.tarPath, 0o664)
      assert.equal(await reuseForgejoImage(common, { ...trust, docker: neverDocker, fetchImpl: neverFetch, log: () => {} }), false)
      chmodSync(staged.tarPath, 0o644)
    }

    const symRoot = join(root, 'sym-cache')
    let symlinkSupported = true
    try { symlinkSync(cacheDir, symRoot, 'dir') } catch { symlinkSupported = false }
    if (symlinkSupported) {
      assert.equal(inspectTrustedPath(symRoot, { kind: 'dir', ...trust }).reason, 'symlink')
      assert.equal(await reuseForgejoImage({ ...common, cacheDir: symRoot }, {
        ...trust, docker: neverDocker, fetchImpl: neverFetch, log: () => {},
      }), false)

      const symTarCache = join(root, 'sym-tar-cache')
      const realTar = join(root, 'real.tar')
      writeFileSync(realTar, 'good-tar-payload')
      const symEntry = stagePublisherEntry(symTarCache, {
        name: 'app', sha: base, runId: '2990', payload: 'good-tar-payload', now,
      })
      rmSync(symEntry.tarPath)
      symlinkSync(realTar, symEntry.tarPath)
      assert.equal(await reuseForgejoImage({ ...common, cacheDir: symTarCache }, {
        ...testTrustOptions(symTarCache), docker: neverDocker, fetchImpl: neverFetch, log: () => {},
      }), false)
    }

    for (const badMeta of [
      { schema: 1 }, { provenance: 'runner-save' }, { workflow: 'ci.yml' }, { ref: 'refs/heads/queue/main' },
      { repository: 'attacker/Nessie' }, { size: 0 }, { size: 99999 },
      { expiresAt: new Date(now - 1000).toISOString() },
    ]) {
      const badCache = join(root, `bad-${Math.random().toString(16).slice(2)}`)
      stagePublisherEntry(badCache, {
        name: 'app', sha: base, runId: '2990', payload: 'good-tar-payload', now, metaOverrides: badMeta,
      })
      assert.equal(await reuseForgejoImage({ ...common, cacheDir: badCache }, {
        ...testTrustOptions(badCache), docker: neverDocker, fetchImpl: okFetch, log: () => {},
      }), false, `Expected refusal for ${JSON.stringify(badMeta)}`)
    }

    assert.equal(await reuseForgejoImage({ ...common, now: now + 49 * 3_600_000 }, {
      ...trust, docker: neverDocker, fetchImpl: okFetch, log: () => {},
    }), false)
    assert.equal(await reuseForgejoImage(common, {
      ...trust, docker: neverDocker, log: () => {},
      fetchImpl: async () => ({
        ok: true, status: 200,
        json: async () => ({ ...trustedRun, stopped: '2026-12-10T10:00:00Z', created: '2026-12-10T09:50:00Z' }),
      }),
    }), false)

    for (const status of [404, 503]) {
      assert.equal(await reuseForgejoImage(common, {
        ...trust, docker: neverDocker, log: () => {},
        fetchImpl: async () => ({ ok: false, status, json: async () => ({}) }),
      }), false)
    }

    writeFileSync(staged.tarPath, 'BAD!-tar-payload')
    assert.equal(await reuseForgejoImage(common, { ...trust, docker: neverDocker, fetchImpl: okFetch, log: () => {} }), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('Forgejo reuse fails closed on untrusted run metadata or mismatched OCI revision label', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-forgejo-failclosed-'))
  const cacheDir = join(root, 'verified-production-images')
  const [base, sha, now] = ['b'.repeat(40), 'a'.repeat(40), Date.parse('2026-12-15T12:00:00Z')]
  try {
    stagePublisherEntry(cacheDir, { name: 'admin', sha: base, runId: '2990', payload: 'image-bytes', now })
    const trust = testTrustOptions(cacheDir)
    const common = {
      name: 'admin', sha, base, runId: '2990', repository: 'UnlikeOtherAI/Nessie', archive: join(root, 'out.tar'),
      cacheDir, apiBase: 'https://build1.unlikeotherai.com/api/v1', token: 'tok', now,
    }
    const baseRun = makeForgejoRun(2990, base)
    for (const bad of [
      { commit_sha: 'c'.repeat(40) }, { status: 'failure' }, { is_fork_pull_request: true },
      { workflow_id: 'ci.yml' }, { prettyref: 'queue/main' }, { workflow_source_commit: 'e'.repeat(40) },
    ]) {
      await assert.rejects(() => reuseForgejoImage(common, {
        ...trust, docker: () => assert.fail('must not load untrusted run'), log: () => {},
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ ...baseRun, ...bad }) }),
      }), /does not match trusted main workflow/)
    }

    const dockerCalls = []
    await assert.rejects(() => reuseForgejoImage(common, {
      ...trust, fetchImpl: async () => ({ ok: true, status: 200, json: async () => baseRun }), log: () => {},
      docker: (args) => {
        dockerCalls.push(args[0])
        return JSON.stringify([{ Config: { Labels: { 'org.opencontainers.image.revision': 'd'.repeat(40) } } }])
      },
    }), /verified baseline/)
    assert.deepEqual(dockerCalls, ['load', 'image'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('reuse-ci-image CLI refuses removed --save flag and writes nothing', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-reuse-cli-nosave-'))
  const cacheDir = join(root, 'production-images')
  const archive = join(root, 'image.tar')
  const script = fileURLToPath(new URL('./reuse-ci-image.mjs', import.meta.url))
  writeFileSync(archive, 'tar-payload')
  try {
    const res = spawnSync(process.execPath, [script, '--save'], {
      env: {
        ...process.env, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'push', GITHUB_SHA: '5'.repeat(40),
        GITHUB_RUN_ID: '3001', IMAGE_NAME: 'web', IMAGE_ARCHIVE: archive, IMAGE_REUSE_CACHE_DIR: cacheDir,
      },
      encoding: 'utf8',
    })
    assert.notEqual(res.status, 0)
    assert.match(res.stderr, /Runner-side reusable image saving has been removed/)
    assert.equal(existsSync(cacheDir), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
