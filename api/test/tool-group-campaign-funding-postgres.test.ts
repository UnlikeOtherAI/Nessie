import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createEvaluationCampaign, readEvaluationCampaign } from '../src/services/tool-group-evaluation-campaign-store.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('named campaign origins preserve real birth/owner/cap and survive content deletion without a Run row', async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const externalOrgId = randomUUID(), externalTeamId = randomUUID()
  const organization = await db.organization.create({ data: { name: 'Campaign funding origin fixture', externalOrgId } })
  const project = await db.project.create({ data: { organizationId: organization.id, name: 'Funding fixture' } })
  const team = await db.team.create({ data: { projectId: project.id, name: 'Funding fixture', externalOrgId, externalTeamId } })
  const scope = { organizationId: organization.id, teamId: team.id, createdByUserId: randomUUID(),
    sessionId: randomUUID(),
    identity: { organizationId: externalOrgId, teamId: externalTeamId, subject: randomUUID(), tokenVersion: 1,
      assuranceCredentialId: randomUUID() } }
  const manifest = evaluationFixture().deps.suites!()[0]!.manifest
  const input = { manifest, lineage: { kind: 'initial' as const }, plannedSelectors: [manifest.trials[0]!],
    sourceRevision: '584a5d1a68e7011949a5d0dcb15c031ab8a48c93', creditBudgetIntent: { limitCredits: '12.125' } }
  const campaign = await createEvaluationCampaign(db, scope, input)
  const origin = await db.runBillingOrigin.findUniqueOrThrow({ where: { runId: campaign.id } })
  assert.equal(origin.admittedAt.toISOString(), campaign.createdAt.toISOString())
  assert.equal(origin.ownerSubject, scope.identity.subject)
  assert.equal(origin.budgetRunId, campaign.id)
  assert.equal(origin.projectId, null)
  assert.equal(await db.run.findUnique({ where: { id: campaign.id } }), null)
  await assert.rejects(db.toolGroupEvaluationCampaign.update({ where: { id: campaign.id },
    data: { creditBudgetIntent: { limitCredits: '13' } } }))
  await assert.rejects(db.toolGroupEvaluationCampaign.update({ where: { id: campaign.id },
    data: { sourceRevision: 'a'.repeat(40) } }))
  await assert.rejects(db.runBillingOrigin.update({ where: { runId: campaign.id },
    data: { ownerSubject: randomUUID() } }))
  await assert.rejects(db.runBillingOrigin.delete({ where: { runId: campaign.id } }))
  const other = { ...scope, createdByUserId: randomUUID(), identity: { ...scope.identity, subject: randomUUID() } }
  const independent = await createEvaluationCampaign(db, other, input)
  assert.notEqual(campaign.id, independent.id)
  await assert.rejects(readEvaluationCampaign(db, other, campaign.id), { code: 'EVALUATION_NOT_FOUND' })
  await db.toolGroupEvaluationCampaign.delete({ where: { id: campaign.id } })
  assert.deepEqual(await db.runBillingOrigin.findUniqueOrThrow({ where: { runId: campaign.id } }), origin)
  await db.organization.delete({ where: { id: organization.id } })
  assert.deepEqual(await db.runBillingOrigin.findUniqueOrThrow({ where: { runId: campaign.id } }), origin)
})
