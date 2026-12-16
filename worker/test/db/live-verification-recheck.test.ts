import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { checkTicketLiveVerification } from '@nessie/team-admin'
import { sweepStandaloneVerification } from '../../src/control/standalone-verification-sweep.js'
import { forgejoDeploymentContainsMerge } from '../../src/run/forgejo-deployment-ancestry.js'

const merged = 'a'.repeat(40)
const intermediate = 'b'.repeat(40)
const deployed = 'c'.repeat(40)
const unrelated = 'd'.repeat(40)

test('Forgejo containment comes from the exact deployed commit and its returned ancestors', async () => {
  const commit = (sha: string, ...parents: string[]) => ({ sha, parents: parents.map(sha => ({ sha })) })
  let commits = [commit(deployed, intermediate), commit(intermediate, merged)]
  const request = async (path: string) => {
    assert.equal(path, `/repos/acme/release/compare/${merged}...${deployed}`)
    return { commits }
  }
  assert.equal(await forgejoDeploymentContainsMerge(request, 'acme/release', merged, deployed), true)
  commits = [commit(deployed, unrelated), commit(intermediate, merged), commit(merged)]
  assert.equal(await forgejoDeploymentContainsMerge(request, 'acme/release', merged, deployed), false)
  commits = [commit(intermediate, merged)]
  assert.equal(await forgejoDeploymentContainsMerge(request, 'acme/release', merged, deployed), false)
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
