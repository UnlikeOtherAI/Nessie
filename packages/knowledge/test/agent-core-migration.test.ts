import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createNativeKnowledgeProvider } from '../src/native-provider.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('core updates reject stale pairs and foreign bindings, then bind valid replacement files', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `agent-core-cas-${suffix}` },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({
    data: { name: `agent-core-project-${suffix}`, organizationId: organization.id },
  })
  const agent = await prisma.agent.create({
    data: {
      name: `Core agent ${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
    },
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: agent.id,
      metadata: { agentDocs: true },
      name: `${agent.name} — Documents`,
      organizationId: organization.id,
      ownerAgentId: agent.id,
      projectId: project.id,
      visibility: 'private',
    },
  })

  const initialVersions = new Map<'identity' | 'working_rules', string>()
  for (const [role, filename] of [
    ['identity', 'AGENTS.md'],
    ['working_rules', 'personality.md'],
  ] as const) {
    const attachment = await prisma.attachment.create({
      data: {
        filename,
        kind: 'file',
        mime: 'text/markdown; charset=utf-8',
        organizationId: organization.id,
        sizeBytes: 7n,
        storageKey: `agent-core-test/${randomUUID()}`,
      },
    })
    const page = await prisma.knowledgePage.create({
      data: {
        createdBy: agent.id,
        documentRole: role,
        kind: 'file',
        organizationId: organization.id,
        projectId: project.id,
        sensitivityTier: space.sensitivityTier,
        spaceId: space.id,
        status: 'published',
        title: filename,
        visibility: space.visibility,
      },
    })
    const version = await prisma.knowledgePageVersion.create({
      data: {
        attachmentId: attachment.id,
        authorId: agent.id,
        authorType: 'agent',
        body: `<p>${role}</p>`,
        pageId: page.id,
        sourceContentHash: randomUUID().replaceAll('-', ''),
        versionNumber: 1,
      },
    })
    await prisma.knowledgePage.update({
      where: { id: page.id },
      data: { publishedVersionId: version.id },
    })
    await prisma.agentCoreDocument.create({
      data: { agentId: agent.id, pageId: page.id, role },
    })
    initialVersions.set(role, version.id)
  }
  await prisma.operationReceipt.create({
    data: {
      scopeKind: 'agent_core_document_migration',
      scopeId: 'agent',
      operationKey: agent.id,
      id: randomUUID(),
      organizationId: organization.id,
      inputHash: randomUUID().replaceAll('-', ''),
      payload: { documentCount: 2, migratedAt: new Date().toISOString() },
    },
  })

  const draftText = new Map<string, string>()
  const drafts = []
  for (const [role, filename] of [
    ['identity', 'AGENTS.md'],
    ['working_rules', 'personality.md'],
  ] as const) {
    const attachment = await prisma.attachment.create({
      data: {
        filename,
        kind: 'file',
        mime: 'text/markdown; charset=utf-8',
        organizationId: organization.id,
        sizeBytes: 12n,
        storageKey: `agent-core-test/${randomUUID()}`,
      },
    })
    draftText.set(attachment.id, `${filename} replacement`)
    drafts.push({
      attachmentId: attachment.id,
      expectedPublishedVersionId: role === 'identity'
        ? initialVersions.get(role)
        : randomUUID(),
      role,
    })
  }
  const providerOptions = {
    readMarkdownAttachment: async (attachmentId: string) => {
      const body = draftText.get(attachmentId)
      return body === undefined ? null : Readable.from([Buffer.from(body)])
    },
  }
  const provider = createNativeKnowledgeProvider(prisma, providerOptions)
  assert.ok(provider.updateAgentCoreDocuments)

  const result = await provider.updateAgentCoreDocuments({
    agentId: agent.id,
    authorId: randomUUID(),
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
    select: { role: true, pageId: true, page: { select: { publishedVersionId: true } } },
  })
  assert.deepEqual(
    new Map(published.map((entry) => [entry.role, entry.page.publishedVersionId])),
    initialVersions,
  )

  const validDrafts = drafts.map((draft) => ({
    ...draft, expectedPublishedVersionId: initialVersions.get(draft.role),
  }))
  const update = {
    agentId: agent.id, authorId: randomUUID(), authorType: 'user' as const,
    drafts: validDrafts, organizationId: organization.id, projectId: project.id, spaceId: space.id,
  }
  const identity = validDrafts.find((draft) => draft.role === 'identity')
  const wrongPage = published.find((entry) => entry.role === 'working_rules')
  assert.ok(identity && wrongPage)
  await prisma.attachment.update({ where: { id: identity.attachmentId },
    data: { knowledgePageId: wrongPage.pageId } })
  await assert.rejects(provider.updateAgentCoreDocuments(update), /belongs to another document/)
  assert.equal(await prisma.knowledgePageVersion.count({ where: { page: { spaceId: space.id } } }), 2,
    'a mismatched binding rolls back both versions')
  await assert.rejects(provider.updateAgentCoreDocuments({ ...update, organizationId: randomUUID() }),
    /attachment was not found in this organization/, 'another organisation cannot claim the staged bytes')
  await prisma.attachment.update({ where: { id: identity.attachmentId }, data: { knowledgePageId: null } })
  let advances = 0
  const losing = new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (action: (tx: unknown) => Promise<unknown>) => target.$transaction(async (tx) => action(new Proxy(tx, {
      get(client, property) {
        if (property !== 'knowledgePage') return Reflect.get(client, property)
        return new Proxy(client.knowledgePage, { get(delegate, method) {
          if (method !== 'updateMany') return Reflect.get(delegate, method)
          return async (args: Parameters<typeof delegate.updateMany>[0]) => {
            advances += 1
            if (advances === 2) return { count: 0 }
            return delegate.updateMany(args)
          }
        } })
      },
    })))
  } })
  const losingProvider = createNativeKnowledgeProvider(losing, providerOptions)
  assert.ok(losingProvider.updateAgentCoreDocuments)
  assert.deepEqual(await losingProvider.updateAgentCoreDocuments(update), { kind: 'stale' })
  assert.equal(advances, 2, 'the refusal happens after the first role advanced inside the transaction')
  assert.equal(await prisma.knowledgePageVersion.count({ where: { page: { spaceId: space.id } } }), 2)
  const afterRollback = await prisma.agentCoreDocument.findMany({ where: { agentId: agent.id },
    select: { role: true, page: { select: { publishedVersionId: true } } } })
  assert.deepEqual(new Map(afterRollback.map((entry) => [entry.role, entry.page.publishedVersionId])), initialVersions)
  for (const draft of validDrafts) {
    const staged = await prisma.attachment.findUniqueOrThrow({ where: { id: draft.attachmentId } })
    assert.equal(staged.knowledgePageId, null,
      'a stale result leaves no reference that staged-file cleanup could accidentally delete')
  }
  assert.equal((await provider.updateAgentCoreDocuments(update)).kind, 'updated')
  const currentMappings = await prisma.agentCoreDocument.findMany({ where: { agentId: agent.id },
    include: { page: { select: { publishedVersionId: true } } } })
  const identityPage = currentMappings.find((mapping) => mapping.role === 'identity')!
  const policyOwners = [agent.id]
  for (const mapping of currentMappings) {
    const owner = await prisma.agent.create({ data: {
      name: `Private owner ${mapping.role}`, organizationId: organization.id, projectId: project.id,
    } })
    policyOwners.push(owner.id)
    await prisma.knowledgePage.update({ where: { id: mapping.pageId }, data: { privateToAgentId: owner.id } })
  }
  const corePolicyIds: string[] = []
  let nativeEntered!: () => void, coreEntered!: () => void, releaseNative!: () => void
  const nativeReady = new Promise<void>((resolve) => { nativeEntered = resolve })
  const coreReady = new Promise<void>((resolve) => { coreEntered = resolve })
  const nativeHold = new Promise<void>((resolve) => { releaseNative = resolve })
  const observe = (kind: 'native' | 'core') => new Proxy(prisma, { get(target, key) {
    if (key !== '$transaction') return Reflect.get(target, key)
    return (action: (tx: unknown) => Promise<unknown>) => target.$transaction(async (tx) => action(new Proxy(tx, {
      get(client, property) {
        if (property === '$executeRaw' && kind === 'core') {
          return async (...args: Parameters<typeof client.$executeRaw>) => {
            const sql = args[0] as { values?: unknown[] }
            const policy = sql.values?.find((value) => typeof value === 'string' && value.endsWith(':tool_policy'))
            if (typeof policy === 'string') corePolicyIds.push(policy.replace(':tool_policy', ''))
            const pending = client.$executeRaw(...args)
            if (typeof policy === 'string') coreEntered()
            return pending
          }
        }
        if (property !== '$queryRaw') return Reflect.get(client, property)
        return async (query: TemplateStringsArray | { sql?: string }, ...values: unknown[]) => {
          const text = Array.isArray(query) ? query.join('?') : (query as { sql?: string }).sql ?? ''
          const locksPage = text.includes('FOR UPDATE') || text.includes('FOR NO KEY UPDATE')
          if (!text.includes('FROM knowledge_pages') || !locksPage) {
            return client.$queryRaw(query as never, ...values)
          }
          const rows = await client.$queryRaw(query as never, ...values)
          if (kind === 'native') { nativeEntered(); await nativeHold }
          return rows
        }
      },
    })), { timeout: 30_000 })
  } })
  const native = createNativeKnowledgeProvider(observe('native'), providerOptions).restoreVersion({
    organizationId: organization.id, pageId: identityPage.pageId,
    versionId: identityPage.page.publishedVersionId!, authorType: 'user', authorId: update.authorId,
  })
  await nativeReady
  const racingProvider = createNativeKnowledgeProvider(observe('core'), providerOptions)
  assert.ok(racingProvider.updateAgentCoreDocuments)
  const racedDrafts = validDrafts.map((draft) => {
    const mapping = currentMappings.find((entry) => entry.role === draft.role)!
    return { ...draft, expectedPublishedVersionId: mapping.page.publishedVersionId! }
  })
  const raced = racingProvider.updateAgentCoreDocuments({ ...update, drafts: racedDrafts })
  await coreReady
  releaseNative()
  const [restored, racedResult] = await Promise.all([native, raced])
  assert.ok(restored)
  assert.equal(racedResult.kind, 'stale', 'the core writer sees the native edit after acquiring the shared page lock')
  assert.deepEqual(corePolicyIds.slice(0, policyOwners.length), policyOwners.sort(),
    'all page owners are locked in one globally sorted union before any page row')
  assert.equal(await prisma.knowledgePageVersion.count({ where: { page: { spaceId: space.id } } }), 5)
  for (const draft of validDrafts) {
    const attachment = await prisma.attachment.findUniqueOrThrow({ where: { id: draft.attachmentId } })
    assert.equal(attachment.knowledgePageId, published.find((entry) => entry.role === draft.role)?.pageId,
      'replacement bytes authorize through their own canonical document')
  }
})
