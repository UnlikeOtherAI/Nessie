import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { readCommsEndpointAuthorityBinding } from '../src/comms-endpoint-authority-binding.js'
import { CommsSourceAuthorityError } from '../src/comms-source-authority.js'
import { prepareCommsAgentEndpointAuthority } from '../src/comms-agent-endpoint-authority.js'
import { prepareCommsEndpointMonitor } from '../src/comms-endpoint-monitor.js'
import { setCommsEndpointAgentAccess } from '../src/comms-endpoint-agents.js'
import { authorizeMailEvents } from '../src/mail-event-authority.js'
import { commsSourceFixture } from './comms-source-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('saved responder retains its original manager across replacement logins and consumes no HTTP under locks', async t => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  const manager = f.people[0]!
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpoint.id, userId: manager.id,
    role: 'manager', grantedByUserId: manager.id } })
  const write = { organizationId: f.org.id, endpointId: f.endpoint.id, agentId: f.agent.id,
    mode: 'auto' as const, actorUserId: manager.id }
  await assert.rejects(setCommsEndpointAgentAccess(f.prisma, { ...write, sourceActor: original.raw }),
    error => error instanceof CommsSourceAuthorityError && error.status === 'denied')
  await setCommsEndpointAgentAccess(f.prisma, { ...write, sourceActor: original.actor })
  const input = { endpointId: f.endpoint.id, organizationId: f.org.id, teamId: f.team.id, agentId: f.agent.id }
  const originalBinding = await readCommsEndpointAuthorityBinding(f.prisma, input)
  const prepared = await prepareCommsAgentEndpointAuthority(f.prisma, input, f.deps)
  await f.transaction(async tx => assert.equal(await prepared(tx), true))
  await f.prisma.commsEndpointAgentAccess.update({ where: { endpointId_agentId: {
    endpointId: f.endpoint.id, agentId: f.agent.id } }, data: { questionRevision: { increment: 1 } } })
  await f.transaction(async tx => assert.equal(await prepared(tx), false, 'same-source config change fences old work'))
  const current = await prepareCommsAgentEndpointAuthority(f.prisma, input, f.deps)
  const replacement = await f.identity(0)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: original.proof }, data: { revokedAt: new Date() } })
  await f.transaction(async tx => assert.equal(await current(tx), false))
  await assert.rejects(prepareCommsAgentEndpointAuthority(f.prisma, input, f.deps), CommsSourceAuthorityError)
  await setCommsEndpointAgentAccess(f.prisma, { ...write, sourceActor: replacement.actor })
  const repaired = await prepareCommsAgentEndpointAuthority(f.prisma, input, f.deps)
  await f.transaction(async tx => assert.equal(await repaired(tx), true))
  const oldWork = await prepareCommsAgentEndpointAuthority(f.prisma,
    { ...input, expectedBinding: originalBinding }, f.deps)
  await f.transaction(async tx => assert.equal(await oldWork(tx), false, 'repair cannot adopt an old queued grant'))
  await f.prisma.commsEndpointAgentAccess.delete({ where: { endpointId_agentId: {
    endpointId: f.endpoint.id, agentId: f.agent.id } } })
  await setCommsEndpointAgentAccess(f.prisma, { ...write, sourceActor: replacement.actor })
  const recreated = await prepareCommsAgentEndpointAuthority(f.prisma,
    { ...input, expectedBinding: originalBinding }, f.deps)
  await f.transaction(async tx => assert.equal(await recreated(tx), false, 'recreated grant has a distinct identity'))
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  assert.deepEqual(await f.prisma.user.findMany({ where: { id: { in: f.people.map(person => person.id) } },
    select: { email: true, displayName: true } }), f.people.map(() => ({ email: null, displayName: null })))
})

databaseTest('monitor designation uses the original manager and canonical target facts without impersonating its monitor', async t => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  const [manager, monitor] = f.people
  assert.ok(manager && monitor)
  const mailbox = await f.prisma.mailboxConnection.create({ data: { organizationId: f.org.id,
    teamId: f.team.id, createdByUserId: manager.id, address: 'support@example.test', label: 'Support',
    imapHost: 'mail.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'mail.example.test',
    smtpPort: 465, smtpSecurity: 'tls', username: 'product-mailbox', authorizationOrigin: original.origin } })
  await f.prisma.commsEndpoint.update({ where: { id: f.endpoint.id }, data: { provider: 'email',
    mailboxConnectionId: mailbox.id, monitorUserId: monitor.id, monitorAuthorizationOrigin: original.origin } })
  await f.prisma.commsEndpointGrant.createMany({ data: [manager, monitor].map(person => ({
    endpointId: f.endpoint.id, userId: person.id, grantedByUserId: manager.id, role: 'manager' as const,
  })) })
  const prepared = await prepareCommsEndpointMonitor(f.prisma, f.endpoint.id, f.deps)
  await f.transaction(async tx => assert.equal(await prepared(tx), 'allowed'))
  await f.prisma.commsEndpoint.update({ where: { id: f.endpoint.id },
    data: { monitorAuthorityRevision: { increment: 1 } } })
  await f.transaction(async tx => assert.equal(await prepared(tx), 'denied'))
  f.inactive.add(monitor.id)
  const inactive = await prepareCommsEndpointMonitor(f.prisma, f.endpoint.id, f.deps)
  await f.transaction(async tx => assert.equal(await inactive(tx), 'denied'))
  f.inactive.delete(monitor.id)
  await f.identity(1)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: original.proof }, data: { revokedAt: new Date() } })
  await assert.rejects(prepareCommsEndpointMonitor(f.prisma, f.endpoint.id, f.deps), CommsSourceAuthorityError)
  await f.prisma.commsEndpoint.update({ where: { id: f.endpoint.id },
    data: { monitorAuthorizationOrigin: { ...original.origin,
      tenant: { organizationId: randomUUID(), teamId: f.team.id } } } })
  await assert.rejects(prepareCommsEndpointMonitor(f.prisma, f.endpoint.id, f.deps), CommsSourceAuthorityError)
})

databaseTest('mail event eligibility cannot adopt a newer login or another owner source', async t => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  const input = { organizationId: f.org.id, teamId: f.team.id, userId: f.people[0]!.id,
    sourceOrigin: original.origin }
  assert.equal(await authorizeMailEvents(f.prisma, input, undefined, f.deps), 'allowed')
  assert.equal(await authorizeMailEvents(f.prisma, { ...input, sourceOrigin: null }, undefined, f.deps), 'denied')
  assert.equal(await authorizeMailEvents(f.prisma, { ...input, userId: f.people[1]!.id }, undefined, f.deps), 'denied')
  await f.identity(0)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: original.proof }, data: { revokedAt: new Date() } })
  assert.equal(await authorizeMailEvents(f.prisma, input, undefined, f.deps), 'denied')
})


databaseTest('saved source transport outage retries without using local identity or a replacement login', async t => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpoint.id, userId: f.people[0]!.id,
    role: 'manager', grantedByUserId: f.people[0]!.id } })
  await setCommsEndpointAgentAccess(f.prisma, { organizationId: f.org.id, endpointId: f.endpoint.id,
    agentId: f.agent.id, mode: 'auto', actorUserId: f.people[0]!.id, sourceActor: original.actor })
  f.setUnavailable()
  await assert.rejects(prepareCommsAgentEndpointAuthority(f.prisma, { endpointId: f.endpoint.id,
    organizationId: f.org.id, teamId: f.team.id, agentId: f.agent.id }, f.freshDeps()),
  error => error instanceof CommsSourceAuthorityError && error.status === 'unavailable')
})
