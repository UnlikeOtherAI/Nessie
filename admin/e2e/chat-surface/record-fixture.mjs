import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { StoredReferenceListSchema, TaskListPresentationMessageMetadataSchema, TaskRecordSchema } from '@nessie/schemas'
import { call } from '../navigation/lib/seed.mjs'

const post = (token, path, body) => call(path, { token, method: 'POST', body })

export async function seedChatRecords(prisma, seed, { threadId, channel }) {
  const { token } = seed
  const { user } = await call('/api/auth/me', { token })
  const login = { email: `document-owner-${randomUUID()}@example.test`, password: randomUUID() }
  await post(token, '/api/v1/identity/users', { ...login, displayName: 'Document owner', role: 'member' })
  const owner = await post(null, '/api/auth/session', login)
  const agent = await post(token, '/api/v1/agents', { name: 'Print coordinator', visibility: 'team' })
  await post(token, `/api/v1/agents/${agent.id}/bindings`, { channelId: channel.id })
  const message = { threadId, role: 'assistant', agentId: agent.id }

  const created = []
  for (const title of ['Review proof sheets', 'Order paper', 'Book delivery']) {
    created.push(await post(token, '/api/v1/tasks', { projectId: seed.project.id, title, priority: 'medium' }))
  }
  const listed = TaskRecordSchema.array().parse(await call('/api/v1/tasks?ids=' + created.map(t => t.id).join(','), { token }))
  assert.deepEqual(listed.map(t => t.id).sort(), created.map(t => t.id).sort())
  assert.ok(listed.every(t => t.projectId === seed.project.id && t.viewerCanSetPriority))
  const tickets = await prisma.message.create({ data: { ...message, content: 'Print schedule tickets',
    metadata: TaskListPresentationMessageMetadataSchema.parse({
      taskListPresentation: { schemaVersion: 1, taskIds: listed.map(t => t.id) },
    }),
  } })

  const home = '/api/v1/knowledge/my-docs'
  const { spaceId } = await post(token, home, {})
  const personal = await post(owner.token, home, {})
  const pages = []
  let revoke
  for (let n = 1; n <= 7; n++) {
    const shared = n === 7
    const author = shared ? owner.token : token
    const space = shared ? personal.spaceId : spaceId
    const page = await post(author, `/api/v1/knowledge/spaces/${space}/pages`, {
      title: `Print schedule sheet ${n}`, body: `<p>Press run instructions for sheet ${n}.</p>`,
    })
    const path = '/api/v1/knowledge/pages/' + page.id
    if (shared) {
      await post(author, path + '/shares', { granteeUserId: user.id, access: 'view' })
      revoke = () => call(path + '/shares/' + user.id, { token: author, method: 'DELETE' })
    }
    const readable = await call(path, { token })
    pages.push({ id: readable.id, title: readable.title, spaceId: space })
  }
  // Only the worker can post these pointers. Their inputs are the records
  // returned to this reader, and only the private relation holds the page IDs.
  const documents = await prisma.message.create({ data: { ...message, content: 'Document search results',
    metadata: { referenceList: { schemaVersion: 1, kind: 'documents' } },
    referenceList: { create: { sources: StoredReferenceListSchema.parse({
      kind: 'documents', publishedOnly: false, pageIds: pages.map(p => p.id),
    }) } },
  } })
  return { listed, tickets, pages, documents, revoke }
}
