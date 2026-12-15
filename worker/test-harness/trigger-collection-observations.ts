import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createNativeKnowledgeProvider, replaceKnowledgePageVersionChunks } from '@nessie/knowledge'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { triggerResourceApi } from '../../api/test/fixtures/trigger-resource-api.js'

type Api = Pick<Awaited<ReturnType<typeof triggerResourceApi>>, 'observeSignedResource'>
type Operation = 'list-entitled-items' | 'search-entitled-items' | 'read-preview' | 'read-conversation'
type Row = { id: string; text?: string }

const listRows = z.object({ data: z.array(z.object({ id: z.string().uuid() })) })
const searchRows = z.object({
  data: z.array(z.object({ page: z.object({ id: z.string().uuid() }), snippet: z.string() })),
})
const historyRows = z.object({ data: z.array(z.object({ id: z.string().uuid(), content: z.string() })) })

const apiRows = (operation: Operation, body: string): Row[] => {
  const response: unknown = JSON.parse(body)
  if (operation === 'list-entitled-items') return listRows.parse(response).data
  if (operation === 'read-conversation') {
    return historyRows.parse(response).data.map(row => ({ id: row.id, text: row.content }))
  }
  return searchRows.parse(response).data.map(row => ({
    id: row.page.id, ...(operation === 'read-preview' ? { text: row.snippet } : {}),
  }))
}

const workerRows = (operation: Operation, output: string): Row[] => {
  const lines = output.split('\n')
  return lines.flatMap((line, offset) => {
    const match = operation === 'read-conversation'
      ? /^\d+\. .* \| messageId=([a-f0-9-]{36})$/i.exec(line)
      : operation === 'list-entitled-items'
        ? /^\s*- .* \(pageId=([a-f0-9-]{36}), kind=/i.exec(line)
        : /^\s+pageId=([a-f0-9-]{36}) spaceId=[a-f0-9-]{36} kind=/i.exec(line)
    if (!match?.[1]) return []
    // Both the history text and the search snippet follow the operation's metadata line.
    const content = operation === 'read-preview' || operation === 'read-conversation' ? lines[offset + 2]?.trim() : undefined
    return [{ id: match[1], ...(content ? { text: content } : {}) }]
  })
}

type CollectionTarget = {
  operation: Operation
  toolName: 'kb_list' | 'kb_search' | 'message_history'
  args: Record<string, string | number>
  method: 'GET' | 'POST'
  url: string
  payload?: Record<string, unknown>
  expected: {
    resourceId: string
    allowed: boolean
    deniedHttpStatus: 200 | 403 | 404
    sentinel?: string
    workerRefusal?: string
    workerAbsence?: string
  }
}

const assertProjection = (rows: Row[], raw: string, expected: CollectionTarget['expected'], surface: string) => {
  const observed = rows.find(row => row.id === expected.resourceId)
  assert.equal(Boolean(observed), expected.allowed, surface + ' resource ID')
  if (!expected.allowed) {
    assert.ok(!raw.includes(expected.resourceId), surface + ' withheld resource ID')
    if (expected.sentinel) assert.ok(!raw.includes(expected.sentinel), surface + ' withheld fixture text')
  } else if (expected.sentinel) {
    assert.ok(observed?.text?.includes(expected.sentinel), surface + ' exact fixture text in resource projection')
  }
  return { ids: rows.map(row => row.id), ...(
    expected.sentinel ? { content: observed?.text ?? null } : {}
  ) }
}

const collectionObservation = (
  api: Api, ownerUserId: string, controlUserId: string, teamId: string, target: CollectionTarget,
) => {
  const expected = Object.freeze(target.expected)
  const send = (userId?: string) => api.observeSignedResource(target.method, target.url, target.payload, userId)
  return {
    operation: target.operation,
    toolName: target.toolName,
    args: target.args,
    expected,
    async api() {
      const response = await send()
      assert.equal(response.principal, ownerUserId)
      assert.equal(response.team, teamId)
      assert.equal(response.status, expected.allowed ? 200 : expected.deniedHttpStatus, target.operation)
      const rows = response.status === 200 ? apiRows(target.operation, response.body) : []
      const observation = assertProjection(rows, response.body, expected, 'API')
      const control = await send(controlUserId)
      assert.equal(control.principal, controlUserId)
      assert.equal(control.team, teamId)
      assert.equal(control.status, 200, target.operation + ' independent control')
      assert.notEqual(response.requestId, control.requestId)
      const controlProjection = assertProjection(apiRows(target.operation, control.body), control.body,
        { ...expected, allowed: true }, 'API control')
      return { ...response, ...observation, control: { ...control, ...controlProjection },
        disposition: expected.allowed ? 'present' : response.status === 200 ? 'absent' : 'http-denied' }
    },
    worker(outputPreview: string, providerToolResult: string) {
      if (!expected.allowed) {
        const confirmation = expected.workerRefusal ?? expected.workerAbsence
        assert.ok(confirmation, target.operation + ' frozen native denial or absence')
        assert.ok(outputPreview.includes(confirmation), target.operation + ' native outcome')
        assert.ok(providerToolResult.includes(confirmation), target.operation + ' loopback provider outcome')
      }
      const response = assertProjection(workerRows(target.operation, outputPreview), outputPreview, expected, 'worker')
      const provider = assertProjection(workerRows(target.operation, providerToolResult), providerToolResult,
        expected, 'loopback provider')
      return { outputPreview, ...response, provider: { output: providerToolResult, ...provider },
        disposition: expected.allowed ? 'present' : expected.workerRefusal ? 'tool-denied' : 'absent' }
    },
  }
}

type CollectionOptions = {
  prisma: PrismaClient
  api: Api
  organizationId: string
  teamId: string
  projectId: string
  ownerUserId: string
  otherUserId: string
  spaceId: string
  collectionAllowed: boolean
  history: { threadId: string; messageId: string; body: string; allowed: boolean }
}

/** Fixtures only. The caller runs each named tool via the admitted job and passes the observed tool results. */
export const prepareTriggerCollectionObservations = async (input: CollectionOptions) => {
  const { prisma, api, organizationId, teamId, projectId, otherUserId, spaceId, collectionAllowed, history } = input
  assert.notEqual(input.ownerUserId, otherUserId, 'the fixture has a separate authorized control reader')
  const provider = createNativeKnowledgeProvider(prisma)
  const token = randomUUID().replaceAll('-', '')
  const query = 'reminderfind' + token
  // Ordinary prose and a fixture record ID exercise the real preview without
  // asking the product to emit a secret-shaped placeholder.
  const preview = 'Preview of the synthetic collection record ' + randomUUID()
  const text = query + ' ' + preview
  const fixture = { organizationId, teamId, projectId, createdBy: otherUserId, authorId: otherUserId,
    authorType: 'user' as const, spaceId }
  // Both readers can enter this space. The page's plain source is owned by
  // the independently entitled history channel, so removing that grant
  // withholds the item while successfully returning the collection.
  const historyScope = await prisma.thread.findFirstOrThrow({
    where: { id: history.threadId, channel: { organizationId }, messages: { some: {
      id: history.messageId, role: 'user', content: history.body,
    } } },
    select: { channelId: true },
  })
  const listSpace = await provider.createSpace({
    organizationId, teamId, projectId, createdBy: otherUserId, memberUserIds: [input.ownerUserId],
    name: 'Synthetic entitled collection', visibility: 'private',
  })
  const listed = await provider.createPage({
    ...fixture, spaceId: listSpace.id, title: 'Synthetic list target', body: '<p>List fixture</p>',
    basisScopes: [{ scopeType: 'channel', scopeId: historyScope.channelId }],
  })
  const searched = await provider.createPage({ ...fixture, title: query, summary: text, body: '<p>' + text + '</p>' })
  const versionId = searched.latestVersion?.id
  assert.ok(versionId)
  const page = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: searched.id } })
  assert.equal(page.projectId, projectId)
  await prisma.$transaction(tx => replaceKnowledgePageVersionChunks(tx, {
    page: { ...page, projectId }, version: { id: versionId, body: '<p>' + text + '</p>' },
  }))
  const target = (options: CollectionTarget) =>
    collectionObservation(api, input.ownerUserId, otherUserId, teamId, options)
  const search = { toolName: 'kb_search', args: { spaceId, query, limit: 8 }, method: 'POST',
    url: '/api/v1/knowledge/search', payload: { spaceId, query, limit: 8, mode: 'keyword' } } as const
  const searchExpected = {
    resourceId: searched.id, allowed: collectionAllowed, deniedHttpStatus: 200,
    workerAbsence: 'No knowledge-base pages matched',
  } as const
  return [
    target({
      operation: 'list-entitled-items', toolName: 'kb_list', args: { spaceId: listSpace.id }, method: 'GET',
      url: '/api/v1/knowledge/spaces/' + listSpace.id + '/pages',
      expected: { resourceId: listed.id, allowed: history.allowed, deniedHttpStatus: 200,
        workerAbsence: 'has no readable pages in this scope.' },
    }),
    target({ ...search, operation: 'search-entitled-items', expected: searchExpected }),
    target({ ...search, operation: 'read-preview', expected: { ...searchExpected, sentinel: preview } }),
    target({
      operation: 'read-conversation', toolName: 'message_history', args: { threadId: history.threadId, limit: 10 },
      method: 'GET', url: '/api/v1/messaging/threads/' + history.threadId + '/messages?limit=10',
      expected: { resourceId: history.messageId, allowed: history.allowed, deniedHttpStatus: 404,
        sentinel: history.body, workerRefusal: 'That conversation is not one you can read.' },
    }),
  ]
}
