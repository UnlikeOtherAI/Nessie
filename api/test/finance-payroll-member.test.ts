import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { requirePayrollTeamSubjects } from '../src/services/finance-payroll/member-binding.js'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'

test('payroll member selection checks signed active subjects in the selected UOA team', { skip: !process.env.DATABASE_URL }, async () => {
  const db = new PrismaClient()
  const identity = { organizationId: randomUUID(), teamId: randomUUID(), tokenVersion: 1, subject: randomUUID() }
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const custody = await createUoaAssuranceFixture(identity, { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
    configUrl: 'https://nessie.test/config', clientSecret: 'isolated-fixture', kid: 'fixture',
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() })
  try {
    const org = await db.organization.create({ data: { externalOrgId: identity.organizationId } })
    const project = await db.project.create({ data: { organizationId: org.id, name: 'Payroll member selection' } })
    const team = await db.team.create({ data: { projectId: project.id, externalOrgId: identity.organizationId, externalTeamId: identity.teamId } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
      tenant: { organizationId: org.id, teamId: team.id, projectId: project.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: custody.identity } })
    const member = randomUUID()
    const transport = custody.depsFor((url: URL) => {
      assert.equal(url.pathname, '/org/organisations/' + identity.organizationId + '/teams/' + identity.teamId + '/members')
      assert.equal(url.searchParams.get('status'), 'ACTIVE')
      const ids = url.searchParams.get('subject_ids')!.split(',')
      return { data: ids.includes(member) ? [{ subject: member, status: 'ACTIVE', orgRole: 'member' }] : [], meta: { hasMore: false } }
    })
    await requirePayrollTeamSubjects(db, actor, [member, member], custody.resolver, transport)
    await assert.rejects(requirePayrollTeamSubjects(db, actor, [member, randomUUID()], custody.resolver, transport), /not_found/)
    const elsewhere = { ...actor, tenant: { ...actor.tenant, organizationId: randomUUID() } }
    await assert.rejects(requirePayrollTeamSubjects(db, elsewhere, [member], custody.resolver, transport), /not_found/)
  } finally { await custody.close(); await db.$disconnect() }
})
