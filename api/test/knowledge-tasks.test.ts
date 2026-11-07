import assert from 'node:assert/strict'
import test from 'node:test'
import multipart from '@fastify/multipart'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ReferencedAttachmentError } from '@nessie/runtime'
import { readableKnowledgePageVersionsWhere } from '@nessie/knowledge'
import { makeApp, organizationId, projectId, teamId, userId, taskId, docsSpaceId } from './knowledge-task-fixture.js'

test('POST /my-docs rejects a non-user actor', async () => {
  const agentActorContext: AuthorizedActionContext = {
    actor: { actorType: 'agent', actorId: '00000000-0000-4000-8000-000000000098', roles: [] },
    tenant: { organizationId, projectId, teamId: teamId as never },
    actionContext: { requestId: 'req-my-docs-agent' },
  }
  const { app } = makeApp({ actorContextOverride: agentActorContext })
  const response = await app.inject({ method: 'POST', url: '/api/knowledge-base/my-docs' })

  assert.equal(response.statusCode, 403)
  const payload = response.json() as { error: { code: string } }
  assert.equal(payload.error.code, 'ACTOR_TYPE_NOT_ALLOWED')
  await app.close()
})

test('POST /my-docs provisions a new personal space and audits its creation', async () => {
  const { app, auditLogs, spaceCreateCalls, journalWrites } = makeApp({ existingMyDocsSpaceId: null })
  const response = await app.inject({ method: 'POST', url: '/api/knowledge-base/my-docs' })

  assert.equal(response.statusCode, 200)
  const payload = response.json() as { data: { spaceId: string } }
  assert.equal(payload.data.spaceId, docsSpaceId)
  assert.deepEqual(journalWrites, [{ organizationId, spaceId: docsSpaceId, kind: 'space_updated' }])
  assert.equal(spaceCreateCalls.length, 1)
  assert.equal(spaceCreateCalls[0]?.['userId'], userId)
  assert.equal(spaceCreateCalls[0]?.['visibility'], 'private')
  assert.equal(auditLogs.length, 1)
  assert.equal(auditLogs[0]?.['action'], 'kb.space.created')
  await app.close()
})

test('POST /my-docs is idempotent — reuses an existing space and does not audit again', async () => {
  const existingSpaceId = '00000000-0000-4000-8000-000000000077'
  const { app, auditLogs, spaceCreateCalls } = makeApp({ existingMyDocsSpaceId: existingSpaceId })
  const response = await app.inject({ method: 'POST', url: '/api/knowledge-base/my-docs' })

  assert.equal(response.statusCode, 200)
  const payload = response.json() as { data: { spaceId: string } }
  assert.equal(payload.data.spaceId, existingSpaceId)
  assert.equal(spaceCreateCalls.length, 0)
  assert.equal(auditLogs.length, 0)
  await app.close()
})

test('GET /tasks/:taskId/pages 404s when the task does not exist in this org', async () => {
  const { app } = makeApp({ task: null })
  const response = await app.inject({
    method: 'GET',
    url: `/api/knowledge-base/tasks/${taskId}/pages`,
  })

  assert.equal(response.statusCode, 404)
  const payload = response.json() as { error: { code: string } }
  assert.equal(payload.error.code, 'TASK_NOT_FOUND')
  await app.close()
})

test('ticket document routes reject an unassigned ticket instead of using the session project', async () => {
  const { app, createPageCalls, spaceCreateCalls } = makeApp({
    task: { id: taskId, title: 'Unassigned work', projectId: null },
  })
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/tasks/${taskId}/pages`,
    payload: { title: 'Should not be filed' },
  })

  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error.code, 'TASK_PROJECT_REQUIRED')
  assert.equal(createPageCalls.length, 0)
  assert.equal(spaceCreateCalls.length, 0)
  await app.close()
})

test('GET /tasks/:taskId/pages returns the page envelope shape', async () => {
  const { app, ticketPageQueries, createPageCalls, spaceCreateCalls } = makeApp({
    existingProjectDocsSpaceId: docsSpaceId,
  })
  const response = await app.inject({
    method: 'GET',
    url: `/api/knowledge-base/tasks/${taskId}/pages`,
  })

  assert.equal(response.statusCode, 200)
  const payload = response.json() as { data: unknown[] }
  assert.deepEqual(payload.data, [])
  assert.equal(createPageCalls.length, 0)
  assert.equal(spaceCreateCalls.length, 0)
  assert.deepEqual(ticketPageQueries, [{
    taskId,
    organizationId,
    projectId,
    spaceId: docsSpaceId,
    deletedAt: null,
    // Ticket pages exclude any retained version the person cannot read, using
    // the shared version-disclosure predicate for their live reach.
    ...readableKnowledgePageVersionsWhere({
      kind: 'user',
      scopes: [
        { scopeId: userId, scopeType: 'user' },
        { scopeId: projectId, scopeType: 'project' },
        { scopeId: organizationId, scopeType: 'organization' },
      ],
      userId,
    }),
    status: { not: 'archived' },
  }])
  await app.close()
})

test('POST /tasks/:taskId/pages creates a page at the project root with taskId', async () => {
  const { app, auditLogs, createPageCalls } = makeApp({})
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/tasks/${taskId}/pages`,
    payload: { title: 'Design notes', body: '<p>notes</p>' },
  })

  assert.equal(response.statusCode, 201)
  assert.equal(createPageCalls.length, 1)
  assert.equal(createPageCalls[0]?.taskId, taskId)
  assert.equal(createPageCalls[0]?.parentPageId, null)
  assert.equal(createPageCalls[0]?.spaceId, docsSpaceId)
  assert.equal(auditLogs.length, 1)
  assert.equal(auditLogs[0]?.['action'], 'kb.page.created')
  const payloadJson = response.json() as { data: { taskId: string | null } }
  assert.equal(payloadJson.data.taskId, taskId)
  await app.close()
})

test('POST /tasks/:taskId/pages denies before creating the page when policy denies', async () => {
  const { app, createPageCalls } = makeApp({ policyEffect: 'deny' })
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/tasks/${taskId}/pages`,
    payload: { title: 'Design notes' },
  })

  assert.equal(response.statusCode, 403)
  assert.equal(createPageCalls.length, 0)
  await app.close()
})

test('ticket document routes reject a user outside the ticket project before provisioning', async () => {
  const { app, createPageCalls, spaceCreateCalls } = makeApp({ projectMemberships: [] })
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/tasks/${taskId}/pages`,
    payload: { title: 'Foreign ticket note' },
  })

  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error.code, 'POLICY_DENIED')
  assert.equal(createPageCalls.length, 0)
  assert.equal(spaceCreateCalls.length, 0)
  await app.close()
})

const buildMultipartPayload = (filename: string, content: string, mime: string, boundary: string): Buffer =>
  Buffer.from(
    [
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      `Content-Type: ${mime}`,
      '',
      content,
      `--${boundary}--`,
      '',
    ].join('\r\n'),
    'utf8',
  )

test('POST /tasks/:taskId/files stores the upload at the project root without a ticket folder', async () => {
  const { app, auditLogs, createPageCalls } = makeApp({})
  await app.register(multipart)
  await app.ready()

  const boundary = '----kbTaskFilesTestBoundary'
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/tasks/${taskId}/files`,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: buildMultipartPayload('spec.txt', 'hello world', 'text/plain', boundary),
  })

  assert.equal(response.statusCode, 201)
  assert.equal(createPageCalls.length, 1)
  assert.equal(createPageCalls[0]?.kind, 'file')
  assert.equal(createPageCalls[0]?.taskId, taskId)
  assert.equal(createPageCalls[0]?.parentPageId, null)
  assert.equal(auditLogs.length, 1)
  assert.equal(auditLogs[0]?.['action'], 'kb.page.created')
  await app.close()
})

test('ticket file rollback removes staged bytes and preserves a source after lost page acknowledgement', async () => {
  for (const committed of [false, true]) {
    let deleted = false
    let guarded = false
    const { app } = makeApp({
      createProviderPage: async () => {
        throw new Error(committed ? 'Publication acknowledgement was lost' : 'Admission refused')
      },
      fileServiceOverrides: {
        delete: async (_id, _org, _attribution, _scope, options) => {
          guarded = options?.onlyUnreferenced === true
          if (committed && guarded) throw new ReferencedAttachmentError()
          deleted = true
          return true
        },
      },
    })
    await app.register(multipart)
    await app.ready()

    const boundary = '----kbTaskFilesTestBoundary2'
    const response = await app.inject({
      method: 'POST',
      url: `/api/knowledge-base/tasks/${taskId}/files`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: buildMultipartPayload('spec.txt', 'hello world', 'text/plain', boundary),
    })

    assert.equal(response.statusCode, 400)
    assert.equal(guarded, true)
    assert.equal(deleted, !committed)
    await app.close()
  }
})

test('reading and reopening an empty ticket creates no space or folder', async () => {
  const { app, createPageCalls, spaceCreateCalls, ticketPageQueries } = makeApp({})
  for (let read = 0; read < 2; read += 1) {
    const response = await app.inject({ method: 'GET', url: `/api/knowledge-base/tasks/${taskId}/pages` })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data, [])
  }
  assert.equal(createPageCalls.length, 0)
  assert.equal(spaceCreateCalls.length, 0)
  assert.equal(ticketPageQueries.length, 0)
  await app.close()
})

test('the first ticket spreadsheet is created without an enclosing folder', async () => {
  const { app, createPageCalls, spreadsheetHeads } = makeApp({})
  const response = await app.inject({ method: 'POST', url: `/api/knowledge-base/tasks/${taskId}/pages`,
    payload: { title: 'Budget', kind: 'spreadsheet' } })
  assert.equal(response.statusCode, 201, response.body)
  assert.equal(response.json().data.kind, 'spreadsheet')
  assert.equal(createPageCalls.length, 1)
  assert.equal(createPageCalls[0]?.parentPageId, null)
  assert.equal(createPageCalls[0]?.taskId, taskId)
  assert.equal(spreadsheetHeads.length, 1)
  await app.close()
})
