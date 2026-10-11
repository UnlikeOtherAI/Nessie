import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { claimRunBrowserTarget, readRunBrowserTarget } from '../src/browser-target-binding.js'
import { kelpieFixture } from './kelpie-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('parallel browser providers compete for one durable continuation pin', async t => {
  const f = await kelpieFixture(t)
  const child = await f.prisma.run.create({ data: { threadId: f.thread.id, agentId: f.agent.id,
    continuationOfRunId: f.run.id, status: 'running' } })
  const personal = { provider: 'kelpie' as const, installationId: f.hello.installationId }
  const computer = { provider: 'executor' as const, executorId: randomUUID(), handle: 'chrome' }
  const results = await Promise.allSettled([
    claimRunBrowserTarget(f.prisma, f.run.id, personal), claimRunBrowserTarget(f.prisma, child.id, computer),
  ])
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
  const pin = await readRunBrowserTarget(f.prisma, f.run.id)
  assert.deepEqual(await readRunBrowserTarget(f.prisma, child.id), pin)
  await claimRunBrowserTarget(f.prisma, child.id, pin!)
  assert.deepEqual((await f.prisma.run.findUniqueOrThrow({ where: { id: child.id } })).browserTarget, pin)
  await assert.rejects(claimRunBrowserTarget(f.prisma, child.id, pin?.provider === 'kelpie' ? computer : personal),
    /already selected another browser/)
})

dbTest('a new human message may deliberately choose another browser without changing the earlier run', async t => {
  const f = await kelpieFixture(t)
  const first = { provider: 'kelpie' as const, installationId: f.hello.installationId }
  await claimRunBrowserTarget(f.prisma, f.run.id, first)
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Použij tentokrát Chrome, pls' } })
  const child = await f.prisma.run.create({ data: { threadId: f.thread.id, agentId: f.agent.id,
    continuationOfRunId: f.run.id, triggerMessageId: message.id, status: 'running' } })
  const next = { provider: 'executor' as const, executorId: randomUUID(), handle: 'work-chrome' }
  await claimRunBrowserTarget(f.prisma, child.id, next)
  assert.deepEqual(await readRunBrowserTarget(f.prisma, f.run.id), first)
  assert.deepEqual(await readRunBrowserTarget(f.prisma, child.id), next)
})
