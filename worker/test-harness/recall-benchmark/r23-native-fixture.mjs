import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { PrismaClient } from '@prisma/client'
import pg from 'pg'

import { seedBootstrapRecords } from '../../../api/src/db/seed.ts'
import { storeAt } from './corpus.ts'
import { EmbeddingCache } from './embeddings.ts'
import { memoryUuid } from './pack.ts'
import { seedThoughtRoom } from './thoughts-engine.ts'

const dbUrl = new URL(process.env.DATABASE_URL)
export const size = Number(process.env.R23_SIZE)
export const store = process.env.R23_STORE
assert.ok([300, 1000, 3000, 10000, 20000].includes(size) && ['raw', 'resolved'].includes(store))
assert.equal(dbUrl.hostname, '127.0.0.1')
assert.equal(dbUrl.port, '15462')
assert.match(dbUrl.pathname, new RegExp('^/weekly_projection_test_r23_' + size + '_' + store + '_[a-z0-9]+$'))
export const db = new PrismaClient()
export const pool = new pg.Pool({ connectionString: dbUrl.href, max: 1 })
export const queries = ['clue/android#0', 'change/backup-retention#0', 'single/all-hands#1', 'no-answer/near#0']
export const continuation = 'Please open the saved all-hands note and quote its exact wording.'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export function frozenInputs() {
  const root = process.env.R23_PREFIX_ROOT
  const bytes = readFileSync(join(root, 'corpus.json'))
  assert.equal(hash(bytes), '5dca3817945b5d0739373601af53590e1d871ff497429b3a7dbbb1689cc6f774')
  const corpus = JSON.parse(bytes)
  const vectors = join(root, 'embeddings-jina-embeddings-v3.jsonl')
  assert.equal(hash(readFileSync(vectors)), 'b64457877c2503e4294287ec57e40732959ac66af432619d80cb54e4e87829d1')
  const memories = storeAt(corpus, size)
  assert.equal(memories.length, size)
  return { corpus, memories, cache: new EmbeddingCache(vectors, true, null) }
}

export async function request(token, path, body, method = body === undefined ? 'GET' : 'POST') {
  const response = await fetch('http://127.0.0.1:15454' + path, { method, redirect: 'error',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(method + ' ' + path + ' returned HTTP ' + response.status)
  return response.status === 204 ? null : (await response.json()).data
}

export async function makeRoom(owner, base, inputs, key) {
  const room = await request(owner, '/api/v1/messaging/channels', { label: 'R23 ' + key + ' ' + randomUUID().slice(0, 8),
    teamId: base.teamId, projectId: base.projectId, visibility: 'protected' })
  const login = { email: 'r23-' + randomUUID() + '@example.test', password: randomUUID() + 'Aa1!' }
  await request(owner, '/api/v1/identity/users', { ...login, displayName: 'R23 synthetic member', role: 'member', channelIds: [room.id] })
  const member = await request(null, '/api/auth/session', login)
  assert.equal(member.me.user.email, login.email)
  const actorId = member.me.user.id
  const membership = await db.organizationMember.findFirstOrThrow({ where: { userId: actorId, organizationId: base.organizationId } })
  assert.equal(membership.role, 'member')
  const agent = await request(owner, '/api/v1/agents', { name: 'R23 reader ' + randomUUID().slice(0, 8),
    role: 'Workspace assistant', effort: 'low', contextStrategy: 'standard', visibility: 'team' })
  await request(owner, '/api/v1/agents/' + agent.id + '/bindings', { channelId: room.id })
  assert.equal((await request(owner, '/api/v1/agents/' + agent.id + '/memory', { enabled: true }, 'PUT')).enabled, true)
  const thread = await db.thread.findFirstOrThrow({ where: { channelId: room.id, agentId: null } })
  const idOf = key => memoryUuid(room.id + '/' + key)
  const idMap = new Map()
  const scope = { ...base, roomId: room.id, askerId: actorId, agentId: agent.id }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await seedThoughtRoom(client, inputs.cache, inputs.memories, scope, 'jina-embeddings-v3', idOf, idMap)
    if (store === 'resolved') {
      const old = inputs.memories.filter(row => row.supersededBy !== null).map(row => idOf(row.id))
      assert.equal(old.length, 18)
      const result = await client.query('UPDATE thoughts SET deleted_at=now() WHERE audience_id=$1 AND id=ANY($2::uuid[])',
        [room.id, old])
      assert.equal(result.rowCount, old.length)
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
  const live = await db.thought.count({ where: { audienceId: room.id, deletedAt: null } })
  assert.equal(live, size - (store === 'resolved' ? 18 : 0))
  return { roomId: room.id, threadId: thread.id, agentId: agent.id, actorId, token: member.token, live, idOf, idMap }
}

if (process.argv.includes('--bootstrap')) {
  try {
    assert.equal(await db.thought.count(), 0)
    await seedBootstrapRecords(db, { displayName: 'R23 local fixture owner', email: 'r23-owner@example.test' })
  } finally { await db.$disconnect(); await pool.end() }
}
