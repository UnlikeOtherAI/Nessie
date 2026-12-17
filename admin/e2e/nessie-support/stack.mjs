// The stack both Nessie Support drivers run on: a fresh local organisation with
// Jana in its first team and Petra, its owner, also in a second team that stands
// for UnlikeOtherAI's support team, served by an API that knows that team.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { call } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, readBootstrapToken, startApi, stopProcess } from '../navigation/lib/servers.mjs'

export const post = (path, token, body) => call(path, { token, method: 'POST', body })

export async function waitFor(label, read, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs
  do {
    const result = await read()
    if (result) return result
    await delay(250)
  } while (Date.now() < end)
  throw new Error('Timed out waiting for ' + label)
}

/**
 * Refuse anything but a dedicated loopback nessie_support_* database, then drop
 * every environment variable but the OS runtime, the database and `keep`: the
 * servers inherit this environment, never the operator's provider, vault or
 * deployment settings.
 */
export function isolateEnvironment(keep = []) {
  const database = new URL(process.env.DATABASE_URL || 'about:blank')
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)
    && /^\/nessie_support_[a-z0-9_]+$/.test(database.pathname), 'use a dedicated loopback nessie_support_* database')
  const runtimeKeys = new Set([
    'DATABASE_URL', 'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'HOME', 'USERPROFILE',
    'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TZ', 'PRISMA_QUERY_ENGINE_LIBRARY', ...keep,
  ])
  for (const key of Object.keys(process.env)) {
    if (!runtimeKeys.has(key.toUpperCase()) && !key.startsWith('NAV_E2E_')) delete process.env[key]
  }
}

async function seedPeople(api) {
  const bootstrapToken = readBootstrapToken(api)
  assert.ok(bootstrapToken, 'expected a fresh local bootstrap')
  const petra = { email: 'petra@example.test', password: randomUUID() }
  const { token } = await post('/api/auth/bootstrap', null, { bootstrapToken, displayName: 'Petra Dvořák', ...petra })
  const jana = await addMember(token, 'jana@example.test', 'Jana Novak')
  const [home] = await call('/api/v1/identity/teams', { token })
  const support = await post('/api/v1/identity/teams', token, { name: 'Nessie Support', organizationWide: true })
  const { context } = await call('/api/auth/me', { token })
  return { petra, jana, home, support, organizationId: context.organizationId }
}

/** A member of the owner's team, returned as the credentials to sign in with. */
export async function addMember(ownerToken, email, displayName) {
  const person = { email, password: randomUUID() }
  await post('/api/v1/identity/users', ownerToken, { ...person, displayName, role: 'member' })
  return person
}

export async function signIn(person, team, organizationId) {
  const { token } = await post('/api/auth/session', null, person)
  const switched = await post('/api/auth/switch-context', token, {
    organizationId, projectId: team.projectId, teamId: team.id,
  })
  return switched.token
}

/** The person's Personal Assistant: its agent, direct message and default thread. */
export async function personalAssistant(token) {
  await post('/api/v1/messaging/personal-assistant/bootstrap', token, {}).catch(error => {
    if (!error.message.includes('AGENT_AVATAR_GENERATION_UNAVAILABLE')) throw error
  })
  return call('/api/v1/messaging/personal-assistant', { token })
}

/**
 * Seed the organisation, then restart the API with `NESSIE_SUPPORT_TEAM_ID`,
 * which it reads from its environment. `modelEnv` names the inference endpoint.
 */
export async function startSupportStack(prisma, modelEnv) {
  assert.equal(await prisma.user.count(), 0, 'use a freshly migrated unbootstrapped database')
  await assertFreshServersAvailable()
  const storage = await mkdtemp(join(tmpdir(), 'nessie-support-'))
  Object.assign(process.env, { NESSIE_API_HOST: '127.0.0.1', NESSIE_DB_POOL_MAX: '5', NESSIE_STORAGE_LOCAL_PATH: storage,
    NESSIE_AUTH_SECRET: randomUUID(), NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: 'support-fixture',
    NESSIE_ENCRYPTION_KEY_RING: JSON.stringify({ 'support-fixture': randomUUID() }), ...modelEnv })
  let api, seed
  try {
    api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000 })
    seed = await seedPeople(api)
    await stopProcess(api)
    process.env.NESSIE_SUPPORT_TEAM_ID = seed.support.id
    api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000 })
  } catch (error) {
    await stopProcess(api)
    await rm(storage, { recursive: true, force: true })
    throw error
  }
  return {
    seed,
    stop: async () => {
      await stopProcess(api)
      await rm(storage, { recursive: true, force: true })
    },
  }
}
