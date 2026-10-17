import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { createTeamEnvironmentInTransaction } from '@nessie/team-admin'
import { withBudgetScopeNames } from '../src/services/budget-scope-names.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('budget names use live UOA hierarchy labels and preserve product project names', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const suffix = randomUUID()
  const externalOrgId = `budget-org-${suffix}`
  const externalTeamId = `budget-team-${suffix}`
  const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
  const anchor = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    externalOrgId,
    externalTeamId,
    name: null,
    organizationId: organization.id,
  }))
  const productProject = await prisma.project.create({
    data: {
      channelRoot: true,
      name: 'Product-owned rollout',
      organizationId: organization.id,
      teamId: anchor.teamId,
    },
  })
  await prisma.team.create({
    data: {
      name: 'Hidden system team',
      projectId: productProject.id,
      systemManaged: true,
    },
  })
  const identity: UoaSessionIdentity = {
    organizationId: externalOrgId,
    teamId: externalTeamId,
    subject: `budget-sub-${suffix}`,
    tokenVersion: 3,
  }
  const scopes = [
    { scopeType: 'organization' as const, scopeId: organization.id },
    { scopeType: 'team' as const, scopeId: anchor.teamId },
    { scopeType: 'project' as const, scopeId: anchor.projectId },
    { scopeType: 'project' as const, scopeId: productProject.id },
  ]
  const teamReads: string[] = []
  let configuredLocalOrgId: string | null = null

  try {
    const live = await withBudgetScopeNames(prisma, organization.id, scopes, {
      uoaIdentity: identity,
      readOrganizationName: async (targetOrgId, actorIdentity) => {
        assert.equal(targetOrgId, externalOrgId)
        assert.deepEqual(actorIdentity, identity)
        return 'Current UOA organization'
      },
      readTeamName: async (target, actorIdentity) => {
        assert.deepEqual(actorIdentity, identity)
        assert.equal(target.externalOrgId, externalOrgId)
        teamReads.push(target.externalTeamId)
        return 'Current UOA team'
      },
    })
    assert.deepEqual(live.map((scope) => scope.scopeName), [
      'Current UOA organization',
      'Current UOA team',
      'Current UOA team',
      'Product-owned rollout',
    ])
    assert.deepEqual(teamReads, [externalTeamId, externalTeamId])

    const unavailable = await withBudgetScopeNames(prisma, organization.id, scopes)
    assert.deepEqual(unavailable.map((scope) => scope.scopeName), [
      null,
      null,
      null,
      'Product-owned rollout',
    ])
    const mismatched = await withBudgetScopeNames(prisma, organization.id, scopes, {
      uoaIdentity: { ...identity, organizationId: `other-org-${suffix}` },
    })
    assert.deepEqual(mismatched.map((scope) => scope.scopeName), [
      null,
      null,
      null,
      'Product-owned rollout',
    ])

    const configuredLocalOrg = await prisma.organization.create({ data: { name: 'Local copy' } })
    configuredLocalOrgId = configuredLocalOrg.id
    const localTeam = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
      name: 'Local team copy',
      organizationId: configuredLocalOrg.id,
    }))
    const localProductProject = await prisma.project.create({
      data: { name: 'Local product project', organizationId: configuredLocalOrg.id },
    })
    const configuredLocal = await withBudgetScopeNames(prisma, configuredLocalOrg.id, [
      { scopeType: 'organization' as const, scopeId: configuredLocalOrg.id },
      { scopeType: 'team' as const, scopeId: localTeam.teamId },
      { scopeType: 'project' as const, scopeId: localProductProject.id },
    ], { uoaConfigured: true })
    assert.deepEqual(configuredLocal.map((scope) => scope.scopeName), [
      null,
      null,
      'Local product project',
    ])
  } finally {
    if (configuredLocalOrgId) await prisma.organization.deleteMany({ where: { id: configuredLocalOrgId } })
    await prisma.organization.delete({ where: { id: organization.id } })
  }
})
