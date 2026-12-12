import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { PrismaClient } from '@prisma/client'
import type { triggerResourceApi } from '../../api/test/fixtures/trigger-resource-api.js'
import type { SeedScope } from './seed-scope.js'
import { digest } from './trigger-evidence-archive.js'

export const ownerlessPageOperation = 'read-ownerless-page-under-exact-private-space-membership'

export async function prepareOwnerlessPageProbe(input: {
  prisma: PrismaClient
  documents: KnowledgeProvider
  api: Awaited<ReturnType<typeof triggerResourceApi>>
  scope: SeedScope
  authorId: string
  allowed: boolean
  denial: string
}) {
  const { prisma, documents, api, scope, authorId, allowed, denial } = input
  const { organizationId, projectId, teamId, userId } = scope
  assert.notEqual(userId, authorId)
  const tenant = { organizationId, projectId, teamId }
  const marker = 'Exact private membership ' + randomUUID()
  const body = '<p>' + marker + '</p>'
  const space = await documents.createSpace({
    ...tenant, name: 'Fixture ownerless space ' + randomUUID(), visibility: 'private',
    createdBy: authorId, memberUserIds: [authorId, userId],
  })
  const page = await documents.createPage({
    ...tenant, title: 'Explicitly granted fixture page', spaceId: space.id, authorId,
    authorType: 'user', createdBy: authorId, body,
  })
  const versionId = page.latestVersion?.id
  assert.ok(versionId)
  const shape = await prisma.knowledgeSpace.findUniqueOrThrow({
    where: { id: space.id },
    select: { id: true, userId: true, ownerAgentId: true, visibility: true, createdBy: true, teamId: true },
  })
  assert.deepEqual(shape, { id: space.id, userId: null, ownerAgentId: null, visibility: 'private',
    createdBy: authorId, teamId })
  const membership = { spaceId_userId: { spaceId: space.id, userId } }
  const granted = await prisma.knowledgeSpaceMember.findUniqueOrThrow({ where: membership })
  const readShape = (response: { status: number; body: string }) => {
    assert.equal(response.status, 200, response.body)
    const { data } = JSON.parse(response.body)
    assert.equal(data.id, page.id)
    assert.equal(data.spaceId, space.id)
    assert.equal(data.latestVersion.id, versionId)
    assert.equal(data.latestVersion.body, body)
  }
  const expected = {
    resourceId: page.id, versionId, sentinel: marker, contentSha256: digest(marker), workerRefusal: denial,
    ownerlessSpace: shape, memberUserId: userId, controlUserId: authorId, membershipId: granted.id,
    sourceBodySha256: digest(body),
  }
  return {
    async observeGrant() {
      if (!allowed) await prisma.knowledgeSpaceMember.delete({ where: membership })
      const observed = await prisma.knowledgeSpaceMember.findUnique({ where: membership })
      assert.equal(observed?.id ?? null, allowed ? granted.id : null)
      return { space: shape, pageId: page.id, versionId, namedMember: userId,
        grantBefore: granted.id, grantAtProtectedRead: observed?.id ?? null }
    },
    probe: {
      operation: ownerlessPageOperation, toolName: 'kb_page_read', args: { pageId: page.id, versionId }, expected,
      async api() {
        const response = await api.observeRead(page.id)
        if (allowed) {
          readShape(response)
          return response
        }
        assert.equal(response.status, 403, response.body)
        assert.ok(!response.body.includes(marker))
        const control = await api.observeSignedResource('GET', '/api/knowledge-base/pages/' + page.id, undefined, authorId)
        readShape(control)
        return { ...response, control }
      },
      worker(output: string, providerOutput: string) {
        assert.equal(output.includes(marker), allowed)
        assert.equal(providerOutput.includes(marker), allowed)
        if (allowed) {
          assert.ok(output.includes(versionId))
          assert.ok(providerOutput.includes(versionId))
        } else assert.equal(output, denial)
        return { output, providerOutput }
      },
    },
  }
}
