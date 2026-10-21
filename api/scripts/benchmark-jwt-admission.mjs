import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { performance } from 'node:perf_hooks'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Run after the API dependency closure is built:
// node --import tsx api/scripts/benchmark-jwt-admission.mjs --baseline-ref <commit>
// Measures the real admission service with deterministic async database/UOA
// collaborators. It does not measure HTTP, PostgreSQL or upstream latency.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const apiRequire = createRequire(resolve(root, 'api/package.json'))
const baselineRef = process.argv[process.argv.indexOf('--baseline-ref') + 1]
if (!process.argv.includes('--baseline-ref') || !baselineRef) throw new Error('--baseline-ref is required')
const baselineSource = (file) => execFileSync('git', ['show', `${baselineRef}:${file}`], {
  cwd: root, encoding: 'utf8', maxBuffer: 2 ** 20,
})
const moduleUrl = (source, file, sessionUrl) => {
  const compiled = stripTypeScriptTypes(source).replace(/from (['"])([^'"]+)\1/g, (_match, _quote, specifier) => {
    const url = specifier === '../auth/session.js' && sessionUrl ? sessionUrl
      : specifier.startsWith('.')
        ? pathToFileURL(resolve(root, dirname(file), specifier.replace(/\.js$/, '.ts'))).href
        : specifier.startsWith('node:') ? specifier : pathToFileURL(apiRequire.resolve(specifier)).href
    return `from ${JSON.stringify(url)}`
  })
  return `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
}
const baselineSessionUrl = moduleUrl(baselineSource('api/src/auth/session.ts'), 'api/src/auth/session.ts')
const baseline = await import(moduleUrl(baselineSource('api/src/services/request-admission.ts'),
  'api/src/services/request-admission.ts', baselineSessionUrl))
const candidate = await import('../src/services/request-admission.ts')
const { issueSessionToken } = await import('../src/auth/session.ts')
const { rememberUoaTeamDirectory } = await import('../src/services/uoa-directory-cache.ts')
const id = randomUUID()
const identity = { organizationId: 'benchmark-org', subject: 'benchmark-subject', teamId: 'benchmark-team', tokenVersion: 0 }
const { token } = await issueSessionToken({ org: id, proj: id, team: id, sub: id, roles: ['member'],
  providerId: 'uoa', providerType: 'uoa', tv: 0, uoaIdentity: identity }, 'synthetic-benchmark-key', 3600)
rememberUoaTeamDirectory(id, { entries: [], pendingInvites: [] })

let calls = {}
const counted = (name, value) => async () => { calls[name] = (calls[name] ?? 0) + 1; return value }
const deps = {
  authSecret: 'synthetic-benchmark-key',
  config: { auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false } },
  getAuthorizationToken: () => token,
  isSessionRevokedById: counted('sid', false),
  authorizeUoaRequest: counted('uoa', { status: 'allowed', role: 'member', teamRoles: {} }),
  prisma: {
    user: { findUnique: counted('user', { id, tokenVersion: 0, superAdmin: false }) },
    organizationMember: {
      findUnique: counted('membership', { role: 'member', deactivatedAt: null }),
      findMany: counted('organizations', []),
    },
    organization: { findUnique: counted('organization', { externalOrgId: identity.organizationId }) },
    projectMember: { findMany: counted('projects', []) },
    teamMember: { findMany: counted('teams', []) },
    refreshToken: { findFirst: counted('refresh', { id }) },
  },
}
const admissions = { baseline: baseline.createRequestAdmission(deps), candidate: candidate.createRequestAdmission(deps) }
const request = () => ({ headers: {} })
for (const admit of Object.values(admissions)) {
  calls = {}
  assert.ok(await admit(request(), null))
  assert.deepEqual(calls, { user: 1, sid: 1, refresh: 1, membership: 1, organization: 1,
    uoa: 1, organizations: 1, projects: 1, teams: 1 })
}
const summarize = (samples, cpu, elapsed, operations) => {
  samples.sort((a, b) => a - b)
  return { meanUs: samples.reduce((a, b) => a + b, 0) / samples.length,
    p95Us: samples[Math.floor(samples.length * 0.95)], p99Us: samples[Math.floor(samples.length * 0.99)],
    cpuUsPerOperation: (cpu.user + cpu.system) / operations, operationsPerSecond: operations / (elapsed / 1000) }
}
const sequential = async (admit, iterations = 5_000) => {
  for (let i = 0; i < 500; i += 1) await admit(request(), null)
  const samples = []
  const cpu = process.cpuUsage()
  const start = performance.now()
  for (let i = 0; i < iterations; i += 1) {
    const began = performance.now()
    assert.ok(await admit(request(), null))
    samples.push((performance.now() - began) * 1000)
  }
  return summarize(samples, process.cpuUsage(cpu), performance.now() - start, iterations)
}
const concurrent = async (admit, concurrency = 16, iterations = 10_000) => {
  let next = 0
  const samples = []
  const cpu = process.cpuUsage()
  const start = performance.now()
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next++ < iterations) {
      const began = performance.now()
      assert.ok(await admit(request(), null))
      samples.push((performance.now() - began) * 1000)
    }
  }))
  return summarize(samples, process.cpuUsage(cpu), performance.now() - start, iterations)
}
const results = []
for (let round = 0; round < 3; round += 1) {
  for (const name of round % 2 ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
    results.push({ round, name, sequential: await sequential(admissions[name]),
      concurrency16: await concurrent(admissions[name]) })
  }
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, baselineRef,
  scope: 'Actual request admission with asynchronous deterministic DB/UOA stubs; excludes HTTP and network latency',
  results }, null, 2))
