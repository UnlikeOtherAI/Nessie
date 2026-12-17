import assert from 'node:assert/strict'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  createNativeKnowledgeProvider, KnowledgeConflictError, KnowledgePageRevisionConflictError,
} from '@nessie/knowledge'
import { emailReplyFixture } from '../../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { runDatabaseTest } from './support.js'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

/** Instrument the existing transaction, keeping its real PostgreSQL row locks and writer. */
const observeWriter = (prisma: PrismaClient, hooks: {
  pageId: string; organizationId: string
  afterRead?: (tx: Prisma.TransactionClient) => Promise<void>
  beforeLock?: (tx: Prisma.TransactionClient) => Promise<void>
}) => new Proxy(prisma, { get(target, property) {
  if (property !== '$transaction') return Reflect.get(target, property)
  return (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => target.$transaction(async tx => {
    let read = false
    return work(new Proxy(tx, { get(inner, key) {
      if (key === '$queryRaw') return async (query: Prisma.Sql | TemplateStringsArray, ...values: unknown[]) => {
        if (Array.isArray(query)) return tx.$queryRaw(query, ...values)
        const statement = (query as Prisma.Sql).sql.replace(/\s+/g, ' ').trim()
        const prefix = 'SELECT id FROM knowledge_pages WHERE id = ?::uuid AND organization_id = ?::uuid'
        const suffixes = [' FOR UPDATE', ' FOR NO KEY UPDATE',
          ' AND deleted_at IS NULL FOR UPDATE', ' AND deleted_at IS NULL FOR NO KEY UPDATE']
        if (statement.startsWith(prefix) && suffixes.includes(statement.slice(prefix.length))) {
          assert.deepEqual(query.values, [hooks.pageId, hooks.organizationId], 'observe the exact canonical page lock')
          await hooks.beforeLock?.(tx)
        }
        return tx.$queryRaw(query)
      }
      if (key === 'knowledgePage') return new Proxy(tx.knowledgePage, { get(delegate, method) {
        if (method !== 'findFirst') return Reflect.get(delegate, method)
        return async (args: Parameters<typeof delegate.findFirst>[0]) => {
          const result = await delegate.findFirst(args)
          if (!read) { read = true; await hooks.afterRead?.(tx) }
          return result
        }
      } })
      return Reflect.get(inner, key)
    } }))
  }, { timeout: 20_000 })
} })

const backendPid = async (tx: Prisma.TransactionClient): Promise<number> =>
  (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid

const assertBlockedBy = async (prisma: PrismaClient, waiting: number, holder: number) => {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
      SELECT ${holder}::integer = ANY(pg_blocking_pids(${waiting}::integer)) AS blocked`
    if (rows[0]?.blocked) return
    await new Promise(done => setTimeout(done, 10))
  }
  assert.fail('the competing canonical writer did not wait on the held page row')
}

for (const first of ['amendment', 'publication'] as const) {
  runDatabaseTest(`published-base amendment and review publication serialize: ${first} first`, async t => {
    const f = await emailReplyFixture(t, { retainOnFailure: true })
    const provider = createNativeKnowledgeProvider(f.prisma)
    const space = await provider.createSpace({ organizationId: f.org.id, projectId: f.project.id,
      teamId: f.team.id, name: 'Decisions', createdBy: f.owner.id, visibility: 'project' })
    const page = await provider.createPage({ organizationId: f.org.id, spaceId: space.id,
      title: 'Decisions', body: '<p>Published A</p>', authorId: f.owner.id, authorType: 'user', createdBy: f.owner.id })
    const a = page.latestVersion!.id
    await provider.publishPage({ organizationId: f.org.id, pageId: page.id, expectedVersionId: a })
    const reviewed = (await provider.updatePage(page.id, { organizationId: f.org.id,
      body: '<p>Reviewed B</p>', authorId: f.owner.id, authorType: 'user' }))!
    const b = reviewed.latestVersion!.id
    const entered = deferred<number>()
    const release = deferred<void>()
    const competing = deferred<number>()
    const held = createNativeKnowledgeProvider(observeWriter(f.prisma, {
      pageId: page.id, organizationId: f.org.id, afterRead: async tx => {
        entered.resolve(await backendPid(tx)); await release.promise
      } }))
    const waiting = createNativeKnowledgeProvider(observeWriter(f.prisma, {
      pageId: page.id, organizationId: f.org.id, beforeLock: async tx => {
        competing.resolve(await backendPid(tx))
      } }))
    const amend = (p: typeof provider) => p.updatePage(page.id, { organizationId: f.org.id,
      baseVersionId: a, expectedRevision: reviewed.revision, body: '<p>Amended A</p>', authorId: f.owner.id, authorType: 'user' })
    const publish = (p: typeof provider) => p.publishPage({ organizationId: f.org.id,
      pageId: page.id, expectedVersionId: b, expectedDraftRevision: 0 })
    const winner = first === 'amendment' ? amend(held) : publish(held)
    const holderPid = await entered.promise
    const loser = first === 'amendment' ? publish(waiting) : amend(waiting)
    // Attach the refusal handler before releasing the real blocked transaction.
    const refused = assert.rejects(loser,
      first === 'amendment' ? KnowledgeConflictError : KnowledgePageRevisionConflictError)
    try { await assertBlockedBy(f.prisma, await competing.promise, holderPid) }
    finally { release.resolve() }
    await winner
    await refused
    const current = (await provider.getPage(f.org.id, page.id))!
    const versions = await provider.listVersions(f.org.id, page.id)
    assert.equal(current.publishedVersionId, first === 'amendment' ? a : b)
    assert.equal(versions.length, 2)
    assert.equal(current.latestVersion?.id, b)
    assert.equal(current.latestVersion?.draftRevision, first === 'amendment' ? 1 : 0)
    assert.equal(current.latestVersion?.body, first === 'amendment' ? '<p>Amended A</p>' : '<p>Reviewed B</p>')
    assert(versions.some(version => version.id === a) && versions.some(version => version.id === b))
    f.markSuccessful()
  })
}
