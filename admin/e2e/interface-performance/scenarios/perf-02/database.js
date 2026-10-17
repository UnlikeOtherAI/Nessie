import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { createPlatformNewsFixture } from '../../../../../api/test/platform-news-fixture.ts'
import { readNewsPage } from '../../../../../api/src/services/platform-news.ts'
import { createDatabaseMeasurement } from '../../harness/database-measurement.mjs'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

/** Exclusive scale evidence, intentionally outside ordinary *.test.ts discovery. */
export const runNewsDatabaseEvaluation = async ({ evidence }) => {
  assert.ok(!process.env.CI, 'Run this exclusive scale evaluation locally')
  assert.ok(evidence && isAbsolute(evidence), 'Use an absolute durable evidence directory')
  assert.ok(relative(repoRoot, evidence).startsWith('..'), 'Evidence must live outside this worktree')
  assert.ok(!resolve(evidence).replaceAll('\\', '/').includes('/.worktrees/'), 'Evidence cannot live in another worktree')
  assert.ok(process.env.DATABASE_URL, 'Privately export the allocated migrated DATABASE_URL')
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_02',
    'This evaluator only writes its allocated exclusive database')
  const connection = new URL(process.env.DATABASE_URL)
  connection.searchParams.set('connection_limit', '4')
  connection.searchParams.set('pool_timeout', '60')
  const prisma = new PrismaClient({ datasources: { db: { url: connection.href } },
    log: [{ emit: 'event', level: 'query' }] })
  const meter = createDatabaseMeasurement(prisma)
  const bodyQueryFingerprints = new Set()
  prisma.$on('query', (event) => {
    if (event.query.includes('"body"')) {
      bodyQueryFingerprints.add(createHash('sha256').update(event.query).digest('hex'))
    }
  })
  const report = { schemaVersion: 1, proof: 'real-postgres-and-injected-http', host: hostname(),
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', windowsHide: true }).trim(),
    recordedAt: new Date().toISOString(), bodyBytesPerArticle: 0, scaleOrder: [100, 1], samples: [], archive: {},
    limitations: [
      'Exclusive News fixture; refuses existing articles and cleans only its own ids. Never runs in CI.',
      'Actual PostgreSQL queries and Fastify response JSON bytes; no network/compression measurement.',
      'One warm-up and one count sample per read. Tunnel elapsed time is not API latency evidence.',
      'Measure 100 then delete only owned older rows for 1: newest identity/read state remain identical.',
      'Local-install functional actor seam; signed live UOA admission has its separate regression.',
      'Browser invalidation, rendered controls and closed-bell traffic remain separate headless evaluations.',
    ] }
  let fixture
  const persist = async () => {
    await mkdir(evidence, { recursive: true })
    await writeFile(resolve(evidence, 'news-database.json'), `${JSON.stringify(report, null, 2)}\n`)
  }
  const measure = async (operation, warm = true) => {
    if (warm) await operation()
    const result = await meter.measure(operation)
    return { ...result, selectsBody: result.measurement.queries.some((row) =>
      bodyQueryFingerprints.has(row.queryFingerprint)) }
  }
  try {
    assert.equal(await prisma.platformNewsArticle.count(), 0,
      'News archive is occupied; use an exclusive empty fixture database. Do not clear foreign rows.')
    fixture = await createPlatformNewsFixture(prisma)
    const body = 'Large News body. '.repeat(1000).trim()
    report.bodyBytesPerArticle = Buffer.byteLength(body)
    const published = []
    const get = async (url) => {
      const response = await fixture.reader.inject({ url })
      assert.equal(response.statusCode, 200, response.body)
      return response
    }
    while (published.length < 100) {
      const article = await fixture.writeArticle({ title: 'Scale publication', body })
      assert.equal(article.body, body, 'the operator response must preserve the canonical fixture body exactly')
      published.push(article)
    }
    const initialMark = await fixture.reader.inject({ method: 'POST', url: '/api/news/read',
      payload: { throughVersion: published.at(-2).publicationVersion } })
    assert.equal(initialMark.statusCode, 200)
    const sample = async (count) => {
      const attention = await measure(() => get('/api/news/attention'))
      const attentionData = attention.value.json().data
      assert.equal(attentionData.unreadCount, 1)
      assert.equal(attentionData.newest.id, published.at(-1).id)
      assert.equal(attention.selectsBody, false)
      assert.equal(attention.measurement.queryCount, 3)
      const attentionBytes = Buffer.byteLength(attention.value.body)
      const recorded = { publishedArticles: count, attention: { jsonBytes: attentionBytes,
        ...attention.measurement } }
      report.samples.push(recorded)
      await persist()
      assert.ok(attentionBytes < 512)
      const page = await measure(() => get('/api/news/archive'))
      recorded.owningFirstPage = { articles: page.value.json().data.length,
        jsonBytes: Buffer.byteLength(page.value.body), ...page.measurement }
      await persist()
      assert.equal(page.measurement.queryCount, 1)
      assert.equal(page.selectsBody, true)
      assert.equal(page.value.json().data.length, Math.min(25, count))
      assert.ok(page.value.json().data.every((row) => row.body === body))
      const legacy = await measure(() => get('/api/news'))
      assert.equal(legacy.value.json().data.articles.length, count)
      recorded.legacyOpenBundle = { articles: count,
        jsonBytes: Buffer.byteLength(legacy.value.body), ...legacy.measurement }
      await persist()
      return { body: attention.value.body, measurement: attention.measurement }
    }
    const hundred = await sample(100)

    const seen = new Set()
    let cursor
    const pages = []
    do {
      const url = `/api/news/archive?limit=25${cursor ? `&cursor=${cursor}` : ''}`
      const page = await measure(() => get(url), false)
      assert.equal(page.measurement.queryCount, 1)
      const { data, meta } = page.value.json()
      for (const article of data) {
        assert.ok(!seen.has(article.id)); seen.add(article.id)
      }
      pages.push({ ids: data.map((row) => row.id), meta, jsonBytes: Buffer.byteLength(page.value.body),
        ...page.measurement })
      if (!meta.hasMore) break
      assert.ok(meta.nextCursor)
      cursor = meta.nextCursor
    } while (seen.size <= published.length)
    assert.deepEqual([...seen], published.slice().reverse().map((row) => row.id))
    assert.equal(pages.length, 4)
    const previousUrl = `/api/news/archive?limit=25&direction=backward&cursor=${pages[1].meta.prevCursor}`
    const previous = await measure(() => get(previousUrl), false)
    assert.deepEqual(previous.value.json().data.map((row) => row.id), pages[0].ids)
    const reload = await measure(() => get('/api/news/archive?limit=25'), false)
    assert.deepEqual(reload.value.json().data.map((row) => row.id), pages[0].ids)
    assert.equal(previous.measurement.queryCount, 1)
    assert.equal(reload.measurement.queryCount, 1)
    const cap = await get('/api/news/archive?limit=100')
    assert.equal(cap.json().data.length, 100)
    assert.equal((await readNewsPage(prisma, { limit: 1000 })).data.length, 100)
    for (const query of [`cursor=${published[0].publicationVersion}`,
      `direction=backward&cursor=${published.at(-1).publicationVersion}`]) {
      assert.deepEqual((await get(`/api/news/archive?${query}`)).json().data, [])
    }
    assert.equal(await prisma.platformNewsArticle.count(), fixture.articleIds.size,
      'Exclusive precondition changed; foreign publications invalidate this scale sample')
    await prisma.platformNewsArticle.deleteMany({ where: { id: { in: published.slice(0, -1).map((row) => row.id) } } })
    const one = await sample(1)
    assert.equal(one.body, hundred.body, 'archive growth must not add any attention payload bytes')
    assert.equal(one.measurement.queryCount, hundred.measurement.queryCount)
    const mark = await measure(() => fixture.reader.inject({ method: 'POST', url: '/api/news/read',
      payload: { throughVersion: published.at(-1).publicationVersion } }), false)
    const mute = await measure(() => fixture.reader.inject({ method: 'PATCH', url: '/api/news/preferences',
      payload: { notificationsMuted: true } }), false)
    assert.equal(mark.value.statusCode, 200)
    assert.equal(mute.value.statusCode, 200)
    assert.equal(mark.selectsBody, false)
    assert.equal(mute.selectsBody, false)
    assert.deepEqual((await get('/api/news/attention')).json().data, {
      newest: { id: published.at(-1).id, title: 'Scale publication', publicationVersion: published.at(-1).publicationVersion },
      unreadCount: 0, notificationsMuted: true,
    })
    report.archive = { pages, previous: previous.measurement, reload: reload.measurement,
      traversalGetCount: pages.length + 2, read: mark.measurement, mute: mute.measurement,
      capJsonBytes: Buffer.byteLength(cap.body), capArticles: 100, reachedArticles: seen.size }
    assert.equal(await prisma.platformNewsArticle.count(), 1,
      'Exclusive precondition changed; foreign publications invalidate this scale sample')
    await persist()
    return report
  } catch (error) {
    report.failure = { type: error.name }
    await persist()
    throw error
  } finally {
    try { await fixture?.close() }
    finally { await prisma.$disconnect() }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
  await runNewsDatabaseEvaluation({ evidence: values.evidence })
}
