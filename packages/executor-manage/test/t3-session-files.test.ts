import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { parseSessionFileOperation, callSessionFiles, transferSessionFile, sessionFileResourcePath,
  SessionFilesError, type SessionFilesTransport } from '../src/t3-session/files/index.js'

const address = { executorId: '12345678-1234-4123-8123-123456789012',
  sessionId: '87654321-1234-4123-8123-123456789012' }
const upload = { method: 'attachments.createUploadUrl', commandId: 'opaque:retry/雪',
  input: { type: 'file', name: 'résumé 雪.txt', mimeType: 'text/plain', sizeBytes: 6 } }

test('file operation keeps original metadata and rejects unknown operations/fields', () => {
  assert.deepEqual(parseSessionFileOperation(upload), upload)
  for (const value of [{ ...upload, method: 'filesystem.browse' }, { ...upload, path: '/private' },
    { ...upload, input: { ...upload.input, path: '/private' } },
    { ...upload, input: { ...upload.input, sizeBytes: 51 * 1024 * 1024 } },
    { ...upload, input: { ...upload.input, type: 'image', mimeType: 'text/html' } }]) {
    assert.throws(() => parseSessionFileOperation(value), SessionFilesError)
  }
})

test('asset resource preserves exact original thread and item identities', () => {
  const value = { method: 'assets.createUrl', commandId: 'asset:1', input: {
    resource: { _tag: 'tool-output-image', threadId: 'thread:雪/1', itemId: 'item:original/2', index: 0 },
  } }
  assert.deepEqual(parseSessionFileOperation(value), value)
})

test('unbound signed transport refuses without reading bytes or treating metadata as authority', async () => {
  const prisma = new Proxy({}, { get() { throw new Error('No database access expected while unbound') } }) as PrismaClient
  const actor = {} as AuthorizedActionContext
  const signal = new AbortController().signal
  await assert.rejects(callSessionFiles({ prisma }, actor, address, upload, signal),
    (error: unknown) => error instanceof SessionFilesError && error.code === 'unbound')
  let consumed = false
  const body = (async function* () { consumed = true; yield Buffer.from('private') })()
  await assert.rejects(transferSessionFile({ prisma }, actor, address, {
    resourceId: 'a'.repeat(32), method: 'PUT', body, signal,
  }), (error: unknown) => error instanceof SessionFilesError && error.code === 'unbound')
  assert.equal(consumed, false)
})

test('resource handles cannot become absolute-path or arbitrary-URL tunnels', () => {
  assert.equal(sessionFileResourcePath(address, 'a'.repeat(32)),
    `/api/v1/executors/${address.executorId}/coding-sessions/${address.sessionId}/files/resources/${'a'.repeat(32)}`)
  for (const value of ['../private', 'C:\\secrets', 'https://untrusted.invalid/file', '%2e%2e', 'a'.repeat(257)]) {
    assert.throws(() => sessionFileResourcePath(address, value), SessionFilesError)
  }
  assert.ok(sessionFileResourcePath(address, 'a'.repeat(32), 'folder/résumé 雪.html')
    .endsWith('/folder/r%C3%A9sum%C3%A9%20%E9%9B%AA.html'))
  for (const path of ['../private', '/absolute', 'C:/secret', 'folder/../../secret', 'folder\\secret']) {
    assert.throws(() => sessionFileResourcePath(address, 'a'.repeat(32), path), SessionFilesError)
  }
})

test('transport preserves exact source ids and rechecks mapping before yielding another chunk', async () => {
  // Local, unbound-IdP orchestration fake only; real database/UOA authority is not qualified here.
  const actor = { actor: { actorType: 'user', actorId: 'file-owner' },
    tenant: { organizationId: 'file-org', teamId: 'file-team' }, actionContext: {} } as AuthorizedActionContext
  let physicalRootKey = 'physical:original'
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    $queryRaw: async () => [],
    executor: { findFirst: async () => ({ id: address.executorId, organizationId: 'file-org',
      activeConnectionEpoch: 1n, authorizationRevision: 1, privateSessionOwner: null,
      organization: { externalOrgId: null } }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }),
      findFirst: async () => ({ id: 'file-owner-membership' }) },
    team: { findFirst: async () => ({ id: 'file-team', externalOrgId: null, externalTeamId: null }) },
    executorHostSession: { findFirst: async (query: { where: { AND: unknown[] } }) => {
      assert.deepEqual(query.where.AND.at(-1), address)
      return { executor: { pairingOwnerUserId: 'file-owner' }, ownerKey: 'original:owner' }
    } },
    executorT3SessionSource: { findUnique: async (query: { where: { executorId_sessionId: unknown } }) => {
      assert.deepEqual(query.where.executorId_sessionId, address)
      return { ...address, environmentId: 'environment:雪/1', threadId: 'thread:original/2', physicalRootKey,
        sourceState: 'retained', environment: { sourceConflict: false }, sourceRoot: { availability: 'available' } }
    } },
  } as unknown as PrismaClient
  const resourceId = 'b'.repeat(32)
  const transport: SessionFilesTransport = {
    call: async ({ target, operation }) => {
      assert.equal(target.environmentId, 'environment:雪/1')
      assert.equal(target.threadId, 'thread:original/2')
      assert.equal(operation.commandId, upload.commandId)
      return { method: 'attachments.createUploadUrl', result: { attachmentId: 'pending:original',
        relativeUrl: sessionFileResourcePath(target, resourceId), expiresAt: Date.now() + 60_000 } }
    },
    transfer: async () => ({ status: 200, headers: {}, body: (async function* () {
      yield Buffer.from('first')
      physicalRootKey = 'physical:reassigned'
      yield Buffer.from('must not escape')
    })() }),
  }
  const signal = new AbortController().signal
  assert.equal((await callSessionFiles({ prisma, transport }, actor, address, upload, signal)).method,
    'attachments.createUploadUrl')
  const response = await transferSessionFile({ prisma, transport }, actor, address,
    { resourceId, method: 'GET', signal })
  const chunks = response.body![Symbol.asyncIterator]()
  assert.equal(Buffer.from((await chunks.next()).value!).toString(), 'first')
  await assert.rejects(chunks.next(),
    (error: unknown) => error instanceof SessionFilesError && error.code === 'changed')
})
