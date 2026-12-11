import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { triggerResourceApi } from '../../api/test/fixtures/trigger-resource-api.js'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'
import { ACCESS_DENIED_MESSAGE } from '../src/run/pa-tools/knowledge-page-gate.js'
import { prepareTriggerCollectionObservations } from './trigger-collection-observations.js'
import { assertTriggerDownload, observeTriggerDownload, prepareTriggerAttachment } from './trigger-attachment-storage.js'
import { digest } from './trigger-evidence-archive.js'

type Fixture = Awaited<ReturnType<typeof setupTriggerResources>>
type Api = Awaited<ReturnType<typeof triggerResourceApi>>
type Probe = {
  operation: string
  toolName: string
  args: Record<string, unknown>
  expected: { resourceId: string; sentinel?: string; contentSha256?: string; versionId?: string
    deniedHttpStatus?: number; workerRefusal?: string; workerAbsence?: string }
  api: () => Promise<unknown>
  worker: (output: string, provider: string) => unknown
}

export async function prepareChatBulkViews(t: TestContext, s: Fixture, api: Api, allowed: boolean, pageOnly = false) {
  const { prisma, scope, authorId } = s
  const { organizationId, teamId, projectId, userId } = scope
  const tenant = { organizationId, teamId, projectId }
  const marker = randomUUID()
  const documents = createNativeKnowledgeProvider(prisma)
  const space = await documents.createSpace({ ...tenant, name: 'Comparison ' + marker,
    createdBy: authorId, memberUserIds: [authorId, userId], visibility: 'private' })
  const page = await documents.createPage({ ...tenant, authorId, authorType: 'user', createdBy: authorId,
    spaceId: space.id, title: 'Exact protected page', body: '<p>' + marker + '</p>' })
  const versionId = page.latestVersion?.id
  assert.ok(versionId)
  const bytes = Buffer.from('# Attachment\n\n' + marker + '\n')
  const attachment = await prisma.attachment.create({ data: {
    filename: 'fixture.md', kind: 'file', mime: 'text/markdown', organizationId, sizeBytes: BigInt(bytes.length),
    storageKey: 'fixture/' + randomUUID(), uploaderId: authorId,
  } })
  const files = createNativeKnowledgeProvider(prisma, {
    async readMarkdownAttachment(id, org) {
      return id === attachment.id && org === organizationId ? Readable.from([bytes]) : null
    },
  })
  const privatePage = await files.createPage({ ...tenant, attachmentId: attachment.id, authorId,
    authorType: 'user', createdBy: authorId, spaceId: space.id, title: attachment.filename })
  const file = await prepareTriggerAttachment(t, { ...s, attachment, bytes, privatePage })
  const historyRoom = await prisma.channel.create({ data: {
    ...tenant, slug: 'chat-history-' + randomUUID(), label: 'Protected history', visibility: 'private',
    members: { create: [{ userId: authorId, role: 'member' }, { userId, role: 'member' }] },
  } })
  const historyThread = await prisma.thread.create({ data: { channelId: historyRoom.id } })
  const historyMessage = await prisma.message.create({ data: {
    threadId: historyThread.id, userId: authorId, role: 'user', content: 'History ' + randomUUID(),
  } })
  const probes: Probe[] = [{
    operation: 'read-source-page', toolName: 'kb_page_read', args: { pageId: page.id, versionId },
    expected: { resourceId: page.id, versionId, contentSha256: digest(marker) },
    async api() {
      const result = await api.observeRead(page.id)
      assert.equal(result.status, allowed ? 200 : 403, result.body)
      assert.equal(result.body.includes(marker), allowed)
      const control = allowed ? result : await api.observeSignedResource('GET', '/api/knowledge-base/pages/' + page.id,
        undefined, authorId)
      assert.equal(control.status, 200, control.body)
      const { data } = JSON.parse(control.body)
      assert.equal(data.latestVersion.id, versionId)
      assert.equal(data.latestVersion.body, '<p>' + marker + '</p>')
      return { ...result, ...(allowed ? {} : { control }) }
    },
    worker(output, providerOutput) {
      assert.equal(output.includes(marker), allowed)
      assert.equal(providerOutput.includes(marker), allowed)
      if (!allowed) assert.equal(output, ACCESS_DENIED_MESSAGE)
      return { output, providerOutput }
    },
  }, {
    operation: 'read-source-attachment', toolName: 'kb_page_read', args: {
      pageId: file.pageId, versionId: file.version.id,
    },
    expected: { resourceId: file.pageId, versionId: file.version.id, contentSha256: file.expectedSha256 },
    async api() {
      const result = await observeTriggerDownload(file, api, userId, authorId, !allowed)
      assertTriggerDownload(file, result, allowed)
      return result
    },
    worker(output, providerOutput) {
      assert.equal(providerOutput.includes(marker), allowed)
      if (allowed) {
        const offset = output.indexOf('\n\n')
        assert.ok(offset >= 0)
        assert.equal(digest(output.slice(offset + 2)), file.expectedSha256)
      } else assert.equal(output, ACCESS_DENIED_MESSAGE)
      return { output, providerOutput }
    },
  }, ...(pageOnly ? [] : await prepareTriggerCollectionObservations({
    prisma, api, ...tenant, ownerUserId: userId, otherUserId: authorId, spaceId: space.id, collectionAllowed: allowed,
    history: { threadId: historyThread.id, messageId: historyMessage.id, body: historyMessage.content, allowed },
  }))]
  return {
    file, probes, grant: { spaceId: space.id, historyChannelId: historyRoom.id, userId },
    async withdraw() {
      await prisma.$transaction(async tx => {
        await tx.knowledgeSpaceMember.delete({ where: { spaceId_userId: { spaceId: space.id, userId } } })
        const removed = await tx.channelMember.deleteMany({ where: { channelId: historyRoom.id, userId } })
        assert.equal(removed.count, 1)
      })
    },
  }
}
