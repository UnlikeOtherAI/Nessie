import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createApiLoggerOptions } from '../src/lib/error-reporting.js'
import { apiSentryOptions } from '../src/lib/sentry-options.js'
import { json, makeRevealWorld, PASSWORD, revealApp } from './support/secret-reveal-world.js'

/**
 * A revealed value travels once, in one `no-store` response, and reaches no
 * log, error report, realtime event or audit row
 * (docs/secret-management-spec.md → "Showing a secret"). Two halves: the
 * source on the value's path is read for every sink it could reach, and the
 * whole flow runs with the server's logger at its most talkative and a
 * realtime hub that records every call, then both are searched for the value
 * and the password. Error reporting runs in its own files
 * (`secret-reveal-error-reporting*.test.ts`), because Sentry is one client per
 * process.
 */
const DATABASE = process.env.DATABASE_URL
const prisma = DATABASE ? new PrismaClient() : (null as unknown as PrismaClient)
const source = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')
const adminSource = (path: string) => readFile(new URL(`../../admin/${path}`, import.meta.url), 'utf8')

const SINKS = [/\bconsole\./u, /\.log\.(?:trace|debug|info|warn|error|fatal)\b/u, /\blogger\b/u, /\bSentry\b/u,
  /\bcapture(?:Exception|Event|Message)\b/u, /\brealtimeHub\b/u, /\bpublish[A-Z(]/u, /\bemitAuditEvent\b/u,
  /\bnotify\w*\(/u, /\benqueue\w*\(/u]

test('nothing on the value\'s server path can hand it to a log, an error report or realtime', async () => {
  for (const path of ['src/routes/secret-reveal.ts', 'src/services/secret-reveal-verification.ts',
    'src/services/secret-vault.ts']) {
    const text = await source(path)
    for (const sink of SINKS) assert.equal(sink.test(text), false, `${path} reaches ${sink}`)
  }
  const route = await source('src/routes/secret-reveal.ts')
  // The value is read into one local and leaves only in the response object.
  const code = route.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
  const uses = code.match(/\bvalue\b/gu) ?? []
  assert.deepEqual(uses.length, 3, 'declared, read from the vault, put in the response — nowhere else')
  assert.match(route, /let value: string\n\s+try \{\n\s+value = await vault\(\)\.revealValue\(/u)
  assert.match(route, /const revealed: SecretReveal = \{ hideAfterSeconds: SECRET_REVEAL_HIDE_AFTER_SECONDS, value \}/u)
  assert.match(route, /reply\.header\('cache-control', 'no-store'\)\n\s+reply\.header\('pragma', 'no-cache'\)/u)
  // The audit row is written before the value leaves, and carries the reference, not the value.
  assert.ok(route.indexOf("action: 'secret.revealed'") < route.indexOf('const revealed: SecretReveal'))
  assert.match(route, /metadata: \{ reference: secret\.reference, scopeType: secret\.scopeType \}/u)
  // The vault's errors are its own fixed sentences; none is built from what it read.
  const infisical = await source('src/services/infisical-vault.ts')
  const read = infisical.slice(infisical.indexOf('async revealValue('), infisical.indexOf('/** Retry a preclaimed create'))
  assert.doesNotMatch(read, /\$\{/u, 'no error message interpolates anything')
  // Error reports never carry a request body: a refused sign-in-again would carry the password.
  const http = (apiSentryOptions({}).integrations as { name: string }[]).find((integration) => integration.name === 'Http')
  assert.ok(http, 'the API configures its own HTTP integration')
  assert.match(await source('src/lib/sentry-options.ts'), /httpIntegration\(\{ maxRequestBodySize: 'none' \}\)/u)
})

test('the browser keeps the value in one component\'s state, private DOM, and no cache', async () => {
  const facade = await adminSource('src/facades/secrets/reveal.ts')
  assert.doesNotMatch(facade, /useQuery|queryKey|setQueryData|localStorage|sessionStorage/u)
  assert.match(facade, /gcTime: 0/u)
  const hook = await adminSource('src/components/features/secrets/useSecretValueReveal.ts')
  assert.match(hook, /reveal\.reset\(\)/u, 'the mutation never keeps the value')
  for (const event of ['blur', 'pagehide', 'visibilitychange']) assert.ok(hook.includes(`'${event}'`), `hides on ${event}`)
  const control = await adminSource('src/components/features/secrets/SecretValueReveal.tsx')
  assert.match(control, /data-nessie-private="secret-value"/u, 'page automation and the page assistant skip it')
  assert.match(control, /translate="no"/u, 'a browser\'s page translation never sends it away')
  // The value is text only: never an attribute, a title, a link or a label.
  assert.doesNotMatch(control, /(?:title|aria-label|href|data-[a-z-]+|value)=\{reveal\.value/u)
  for (const path of ['src/facades/secrets/reveal.ts', 'src/components/features/secrets/useSecretValueReveal.ts',
    'src/components/features/secrets/SecretValueReveal.tsx', 'src/components/features/secrets/SecretRevealVerificationDialog.tsx']) {
    const text = await adminSource(path)
    assert.doesNotMatch(text, /console\.|reportError|Sentry|localStorage|sessionStorage|navigate\(|history\./u, path)
  }
})

test('the whole flow leaves the value and the password in no log line and no realtime call', { skip: !DATABASE }, async () => {
  const world = await makeRevealWorld(prisma)
  const lines: string[] = []
  const realtime: string[] = []
  const hub = new Proxy({}, { get: (_target, name) => (...args: unknown[]) => {
    realtime.push(`${String(name)} ${JSON.stringify(args)}`)
  } })
  const app = revealApp(prisma, world, { realtimeHub: hub, logger: { ...createApiLoggerOptions(), level: 'trace',
    stream: { write: (line: string) => { lines.push(line) } } } })
  const value = `obviously-fake-${randomUUID()}`
  const created = await app.as(world.owner).inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: {
    name: 'LEAK_PROBE', scopeId: world.parentsProjectId, scopeType: 'project', userName: 'probe', value,
  } })
  const reference = String(json(created).data?.reference)
  await app.as(world.owner).inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/reveal`, payload: {} })
  await app.as(world.owner).inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification',
    payload: { currentPassword: 'wrong-password-probe' } })
  await app.as(world.owner).inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification',
    payload: { currentPassword: PASSWORD } })
  const shown = await app.as(world.owner).inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/reveal`, payload: {} })
  assert.equal(json(shown).data?.value, value)
  await app.as(world.member).inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/reveal`, payload: {} })
  await app.as(world.owner).inject({ method: 'PATCH', url: `/api/v1/workflows/secrets/${reference}`, payload: { note: 'edited' } })
  await app.app.close()
  assert.ok(lines.length > 0, 'the logger did log the requests')
  for (const secret of [value, PASSWORD, 'wrong-password-probe']) {
    assert.equal(lines.some((line) => line.includes(secret)), false, 'no log line holds it')
    assert.equal(realtime.some((call) => call.includes(secret)), false, 'no realtime call holds it')
  }
  assert.deepEqual(realtime, [], 'showing, proving and editing publish nothing at all')
  const audit = await prisma.auditLog.findMany({ where: { organizationId: world.organizationId } })
  assert.equal(JSON.stringify(audit).includes(value), false)
})
