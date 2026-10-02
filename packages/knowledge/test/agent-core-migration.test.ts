import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { originalKnowledgeFixture } from './original-knowledge-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a stale two-file core update commits neither required file', async () => {
  const f = await originalKnowledgeFixture('agent-core-cas')
  const { prisma, organization, project, user } = f
  const suffix = randomUUID()
  const agent = await f.run(() => prisma.agent.create({
    data: {
      name: `Core agent ${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: f.team.id,
      ownerUserId: user.id,
    },
  }))
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: user.id,
      metadata: { agentDocs: true },
      name: `${agent.name} — Documents`,
      organizationId: organization.id,
      ownerAgentId: agent.id,
      projectId: project.id,
      teamId: f.team.id,
      visibility: 'private',
    },
  })

  const initialVersions = new Map<'identity' | 'working_rules', string>()
  for (const [role, filename] of [
    ['identity', 'AGENTS.md'],
    ['working_rules', 'personality.md'],
  ] as const) {
    const attachment = await f.run(() => prisma.attachment.create({
      data: {
        filename,
        kind: 'file',
        mime: 'text/markdown; charset=utf-8',
        organizationId: organization.id,
        teamId: f.team.id,
        uploaderId: user.id,
        sizeBytes: 7n,
        storageKey: `agent-core-test/${randomUUID()}`,
      },
    }))
    const page = await f.run(() => prisma.knowledgePage.create({
      data: {
        createdBy: user.id,
        documentRole: role,
        kind: 'file',
        organizationId: organization.id,
        projectId: project.id,
        teamId: f.team.id,
        sensitivityTier: space.sensitivityTier,
        spaceId: space.id,
        status: 'published',
        title: filename,
        visibility: space.visibility,
      },
    }))
    await f.run(() => prisma.attachment.update({
      where: { id: attachment.id }, data: { knowledgePageId: page.id },
    }))
    const version = await f.run(() => prisma.knowledgePageVersion.create({
      data: {
        attachmentId: attachment.id,
        authorId: agent.id,
        authorType: 'agent',
        body: `<p>${role}</p>`,
        pageId: page.id,
        teamId: f.team.id,
        sourceContentHash: randomUUID().replaceAll('-', ''),
        versionNumber: 1,
      },
    }))
    await f.run(() => prisma.knowledgePage.update({
      where: { id: page.id },
      data: { publishedVersionId: version.id },
    }))
    await f.run(() => prisma.agentCoreDocument.create({
      data: { agentId: agent.id, pageId: page.id, role },
    }))
    initialVersions.set(role, version.id)
  }
  await f.run(() => prisma.agentCoreDocumentMigration.create({
    data: {
      agentId: agent.id,
      documentCount: 2,
      organizationId: organization.id,
      sourceHash: randomUUID().replaceAll('-', ''),
    },
  }))

  const draftText = new Map<string, string>()
  const drafts = []
  for (const [role, filename] of [
    ['identity', 'AGENTS.md'],
    ['working_rules', 'personality.md'],
  ] as const) {
    const attachment = await f.run(() => prisma.attachment.create({
      data: {
        filename,
        kind: 'file',
        mime: 'text/markdown; charset=utf-8',
        organizationId: organization.id,
        teamId: f.team.id,
        uploaderId: user.id,
        sizeBytes: 12n,
        storageKey: `agent-core-test/${randomUUID()}`,
      },
    }))
    draftText.set(attachment.id, `${filename} replacement`)
    drafts.push({
      attachmentId: attachment.id,
      expectedPublishedVersionId: role === 'identity'
        ? initialVersions.get(role)
        : randomUUID(),
      role,
    })
  }
  const provider = f.provider({
    readMarkdownAttachment: async (attachmentId) => {
      const body = draftText.get(attachmentId)
      return body === undefined ? null : Readable.from([Buffer.from(body)])
    },
  })
  assert.ok(provider.updateAgentCoreDocuments)

  const result = await provider.updateAgentCoreDocuments!({
    agentId: agent.id,
    authorId: user.id,
    authorType: 'user',
    drafts,
    organizationId: organization.id,
    projectId: project.id,
    spaceId: space.id,
  })

  assert.deepEqual(result, { kind: 'stale' })
  assert.equal(
    await prisma.knowledgePageVersion.count({
      where: { page: { spaceId: space.id } },
    }),
    2,
    'preflight must reject the stale pair before appending either version',
  )
  const published = await prisma.agentCoreDocument.findMany({
    where: { agentId: agent.id },
    select: { role: true, page: { select: { publishedVersionId: true } } },
  })
  assert.deepEqual(
    new Map(published.map((entry) => [entry.role, entry.page.publishedVersionId])),
    initialVersions,
  )
})
