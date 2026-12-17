import assert from 'node:assert/strict'
import type { PrismaClient, WorkUnit } from '@prisma/client'
import { publishVerifiedBranch, type Request } from '../../src/run/dev-ticket-pull-request.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import type { TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'

/** Simulate a lost POST reply. All siblings hold their claims at the same
 * time, then recover by looking up the original PR marker on each branch. */
export async function publishSiblings(db: PrismaClient, units: WorkUnit[]) {
  const route = { repository: { host: 'forge.example', repository: 'demo/app', repositoryId: '987',
    publisher: 'bot', base: 'main', provider: 'forgejo' }, ticketOrigin: 'https://tickets.example' } as TicketWorkspace
  const repo = { id: 987, full_name: 'demo/app' }
  const posts = new Map<string, string>()
  const publish = async (unit: WorkUnit, n: number) => {
    const id = (await db.devTicketWriter.findFirstOrThrow({ where: { workUnitId: unit.id } })).id
    const writer = (await readWriter(db, id))!
    const head = String(n).repeat(40)
    const request: Request = async (path, post) => {
      if (path === '/user') return { login: 'bot' }
      if (path.endsWith('/demo/app')) return repo
      if (path.includes('/branches/')) return { name: unit.branch, commit: { id: head } }
      if (post) {
        assert.equal(posts.has(unit.id), false)
        posts.set(unit.id, String(post.body))
        throw new Error('lost response')
      }
      if (path.includes('/pulls/main/')) return posts.size === units.length
        ? { number: n, head: { ref: unit.branch, repo } } : null
      return { number: n, html_url: 'https://forge.example/demo/app/pulls/' + n, user: { login: 'bot' },
        state: 'open', body: posts.get(unit.id), base: { repo, ref: 'main' }, head: { repo, ref: unit.branch, sha: head } }
    }
    return publishVerifiedBranch(db, writer, { sessionId: writer.id, head }, route, async () => {},
      async () => request, tx => tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id = ${id}::uuid FOR UPDATE`)
  }
  await Promise.allSettled(units.map((unit, i) => publish(unit, i + 1)))
  assert.equal(posts.size, 3)
  await Promise.all(units.map((unit, i) => publish(unit, i + 1)))
  const rows = await db.workUnit.findMany({ where: { id: { in: units.map(u => u.id) } }, orderBy: { branch: 'asc' } })
  assert.deepEqual(rows.map(row => row.pullRequestUrl), [1, 2, 3].map(n => 'https://forge.example/demo/app/pulls/' + n))
  assert.ok(rows.every(r => r.deliveryReceipt && r.lastPrState === 'OPEN'))
}
