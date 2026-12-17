import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { checkTicketLiveVerification } from '@nessie/team-admin'
import { sweepStandaloneVerification } from '../../src/control/standalone-verification-sweep.js'
import { forgejoDeploymentContainsMerge } from '../../src/run/forgejo-deployment-ancestry.js'

const merged = 'a'.repeat(40)
const deployed = 'c'.repeat(40)
const unrelated = 'd'.repeat(40)

test('Forgejo checks the exact deployed history even after more than 250 newer commits', async () => {
  const deployedHistory = [deployed, ...Array.from({ length: 300 }, (_, index) => index.toString(16).padStart(40, '0')), merged]
  const histories = new Map([[deployed, deployedHistory], [unrelated, [unrelated]], [merged, [merged]]])
  const request = async (path: string) => {
    const url = new URL(path, 'https://forgejo.example.test')
    assert.equal(url.pathname, '/repos/acme/release/commits')
    assert.equal(url.searchParams.get('sha'), merged)
    assert.equal(url.searchParams.get('limit'), '1')
    const excluded = histories.get(url.searchParams.get('not') ?? '')
    assert.ok(excluded)
    return histories.get(merged)!.filter(sha => !excluded.includes(sha)).map(sha => ({ sha }))
  }
  assert.equal(await forgejoDeploymentContainsMerge(request, 'acme/release', merged, deployed), true)
  assert.equal(await forgejoDeploymentContainsMerge(request, 'acme/release', merged, unrelated), false)
  assert.equal(await forgejoDeploymentContainsMerge(async () => ({}), 'acme/release', merged, deployed), false)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the existing sweep re-probes standalone proof and catches rollback on PostgreSQL', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Standalone deployment sweep fixture' } })
  try {
    const forgejoRepository = 'https://forgejo.example.test/acme/release'
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Release',
      liveVerificationRequired: true, liveVerificationTarget: { url: 'https://staging.example.test', forgejoRepository } } })
    await prisma.team.create({ data: { projectId: project.id, name: 'Release team' } })
    const ticket = await prisma.task.create({ data: { organizationId: org.id, projectId: project.id, status: 'review',
      liveVerificationAuthority: { projectId: project.id, merge: { id: randomUUID(), recordedByUserId: randomUUID(),
        recordedAt: new Date().toISOString(), mergedSha: merged, pullRequestUrl: `${forgejoRepository}/pulls/12` } } } })
    await prisma.taskEval.create({ data: { taskId: ticket.id, organizationId: org.id, title: 'Feature', sequence: 0,
      liveVerification: { method: 'http_get', path: '/feature', expectedStatus: 200, expectedText: 'Feature' } } })
    let revision = merged
    const transport = async () => new Response('Feature', { headers: { 'x-nessie-source-revision': revision } })
    assert.equal(await checkTicketLiveVerification(prisma, { taskId: ticket.id, transport }), 'verified')
    revision = unrelated
    let probes = 0
    const check: typeof checkTicketLiveVerification = (db, input) => checkTicketLiveVerification(db, {
      ...input, transport: async url => {
        assert.match(String(url), /\/api\/health$/u)
        probes++
        return transport()
      },
    })
    const now = new Date()
    await sweepStandaloneVerification(prisma, now, check)
    await sweepStandaloneVerification(prisma, now, check)
    assert.equal(probes, 1)
    const stopped = await prisma.task.findUniqueOrThrow({ where: { id: ticket.id } })
    assert.equal(stopped.status, 'in_progress')
    assert.equal(await prisma.taskComment.count({ where: { taskId: ticket.id, body: { contains: unrelated } } }), 1)
    await assert.rejects(prisma.task.update({ where: { id: ticket.id }, data: { status: 'done' } }), /LIVE_VERIFICATION_REQUIRED/)
    revision = merged
    await sweepStandaloneVerification(prisma, new Date(now.getTime() + 61_000), check)
    assert.equal(probes, 2)
    await assert.rejects(prisma.task.update({ where: { id: ticket.id }, data: { status: 'done' } }), /LIVE_VERIFICATION_REQUIRED/)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  }
})
