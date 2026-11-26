import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { readChannelRoster } from '../src/services/channel-directory.js'
import { joinPublicChannel } from '../src/services/channels.js'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('current bound channel roster uses exact canonical active membership, independently of display', async () => {
  const prisma = new PrismaClient()
  const id = randomUUID()
  const activeId = randomUUID()
  const inactiveId = randomUUID()
  const identity = { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(), tokenVersion: 3 }
  const activeSubject = randomUUID()
  const inactiveSubject = randomUUID()
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem',
  }).toString()
  const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
    configUrl: 'https://nessie.test/config', clientSecret: 'isolated-fixture', kid: 'fixture', privateKeyPem }
  const custody = await createUoaAssuranceFixture(identity, settings)
  try {
    await prisma.organization.create({ data: { id, externalOrgId: identity.organizationId } })
    await prisma.project.create({ data: { id, organizationId: id, name: 'Product project' } })
    await prisma.team.create({ data: { id, projectId: id, externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId } })
    await prisma.user.createMany({ data: [
      { id, uoaSub: identity.subject }, { id: activeId, uoaSub: activeSubject },
      { id: inactiveId, uoaSub: inactiveSubject },
    ] })
    await prisma.channel.create({ data: { id, organizationId: id, projectId: id, teamId: id,
      label: 'Product room', slug: 'product-room', visibility: 'protected' } })
    await prisma.channelMember.createMany({
      data: [id, activeId, inactiveId].map(userId => ({ channelId: id, userId })),
    })
    const active = [identity.subject, activeSubject].map(subject => ({ subject, orgRole: 'member',
      teamRole: 'member', status: 'ACTIVE', identity: { displayName: null } }))
    let rosterCalls = 0
    let memberActive = true
    const deps = custody.depsFor((url: URL) => {
      if (url.pathname === '/org/assurance/validate') return { ok: true, active: true, assurance_id: 'fixture',
        method: 'sso', policy_generation: 1, expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString() }
      if (url.pathname === '/org/me') return { org: { org_id: identity.organizationId, org_role: 'member',
        teams: [identity.teamId], team_roles: { [identity.teamId]: 'member' } } }
      assert.equal(url.pathname, `/org/organisations/${identity.organizationId}/teams/${identity.teamId}/members`)
      rosterCalls += 1
      assert.ok(['ACTIVE', 'all'].includes(url.searchParams.get('status')!))
      const selected = url.searchParams.get('subject_ids')!.split(',')
      assert.ok(selected.length > 0 && selected.length <= 100)
      const current = active.filter(member => memberActive || member.subject !== activeSubject)
      const people = url.searchParams.get('status') === 'ACTIVE' ? current : [...current,
        { subject: inactiveSubject, orgRole: null, status: 'INACTIVE', identity: { displayName: 'Former member' } }]
      return { data: people.filter(member => selected.includes(member.subject)), meta: { hasMore: false } }
    })
    const admission = createUoaHumanAdmission(prisma, deps)
    const prepared = await prepareActorHumanAuthority(admission, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: id, roles: ['member'] },
      tenant: { organizationId: id, projectId: id, teamId: id },
      actionContext: { requestId: randomUUID(), uoaIdentity: custody.identity },
    }))
    assert.equal(prepared.decision.status, 'allowed')
    assert.ok(prepared.actorContext)
    const viewer = { organizationId: id, teamId: id, userId: id, isOrganizationAdmin: false,
      actorContext: prepared.actorContext, uoaAssuranceResolver: custody.resolver,
      uoaRosterTransport: deps, personDisplays: createLivePersonDisplayResolver(deps) }
    const roster = await readChannelRoster(prisma, viewer, id)
    assert.deepEqual(roster?.map(member => member.userId).sort(), [id, activeId].sort())
    assert.equal(roster?.find(member => member.userId === activeId)?.displayName, null,
      'unknown display does not withdraw active membership')
    assert.ok(rosterCalls >= 2, 'membership and display have independent canonical contracts')
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: id } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: id } }), 0)
    const publicRoom = await prisma.channel.create({ data: { organizationId: id, projectId: id, teamId: id,
      label: 'Public room', slug: 'public-room', visibility: 'public' } })
    const joined = await joinPublicChannel(prisma, { ...viewer, channelId: publicRoom.id })
    assert.equal(joined?.viewerIsMember, true, 'a regular SSO member can join without local organisation or team rows')
    const callsBeforeSibling = rosterCalls
    assert.equal(await readChannelRoster(prisma, { ...viewer, teamId: randomUUID() }, id), null)
    assert.equal(rosterCalls, callsBeforeSibling, 'another selected team is denied before the canonical read')
    memberActive = false
    assert.deepEqual((await readChannelRoster(prisma, viewer, id))?.map(member => member.userId), [id],
      'a removed member is omitted even when their earlier display is cached')
    viewer.personDisplays = createLivePersonDisplayResolver({ ...deps, fetchImpl: async (url, init) => {
      const response = await deps.fetchImpl(url, init)
      await prisma.uoaAssuranceCredential.update({ where: { id: custody.identity.assuranceCredentialId },
        data: { revokedAt: new Date() } })
      return response
    } })
    await assert.rejects(readChannelRoster(prisma, viewer, id), error =>
      (error as { status?: string }).status === 'denied')
  } finally {
    await prisma.organization.deleteMany({ where: { id } })
    await prisma.user.deleteMany({ where: { id: { in: [id, activeId, inactiveId] } } })
    await custody.close()
    await prisma.$disconnect()
  }
})
