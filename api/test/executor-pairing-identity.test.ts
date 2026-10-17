import assert from 'node:assert/strict'
import test from 'node:test'
import { ExecutorError, EXECUTOR_ERROR_CODES } from '@nessie/executor-manage'
import { executorPairingAuthority, executorPairingNames, pairingAuthorityForActor } from '../src/services/executor-pairing-identity.js'
import { withPairingAuthorityFixture } from './executor-pairing-authority-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const denied = (error: unknown) => error instanceof ExecutorError
  && error.code === EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED

dbTest('pairing uses live UOA names, membership and role, and explicit product team links', async () =>
  withPairingAuthorityFixture(async f => {
    const input = { organizationId: f.organizationId, userId: f.userId, identity: f.identity }
    f.state.label = 'Live team'
    f.state.orgRole = 'member'
    // A genuine product project grant is separate from the bound team's anchor.
    const project = await f.prisma.project.create({ data: {
      organizationId: f.organizationId, teamId: f.teamB.id, name: 'Product work',
      members: { create: { userId: f.userId, role: 'admin' } },
    } })
    const result = await executorPairingAuthority(f.prisma, input, f.authority)
    assert.deepEqual(result.options.organization, { id: f.organizationId, name: 'Current org' })
    assert.deepEqual(result.options.teams, [{ id: f.externalB, name: 'Live team', projectIds: [project.id] }])
    assert.equal(result.options.scopes.includes('organization'), false)
    f.state.orgRole = 'owner'
    const manager = await executorPairingAuthority(f.prisma, input, f.authority)
    assert.equal(manager.options.scopes.includes('organization'), true)
    assert.equal((await f.prisma.organization.findUniqueOrThrow({ where: { id: f.organizationId } })).name, null)
  }))

dbTest('pairing refuses missing identity, epoch mismatch, foreign org and withdrawn team membership', async () =>
  withPairingAuthorityFixture(async f => {
    const input = { organizationId: f.organizationId, userId: f.userId, identity: f.identity }
    await assert.rejects(executorPairingAuthority(f.prisma, {
      organizationId: f.organizationId, userId: f.userId,
    }, f.authority), denied)
    await assert.rejects(executorPairingAuthority(f.prisma, {
      ...input, identity: { ...f.identity, tokenVersion: 0 },
    }, f.authority), denied)
    assert.equal(f.state.reads, 0, 'missing or stale authority fails before network I/O')
    f.state.responseOrgId = 'foreign'
    await assert.rejects(executorPairingAuthority(f.prisma, input, f.authority), denied)
    f.state.responseOrgId = f.externalOrgId
    f.state.allowed = []
    await assert.rejects(executorPairingAuthority(f.prisma, input, f.authority), denied)
  }))

dbTest('pairing team options omit projects the person cannot administer', async () =>
  withPairingAuthorityFixture(async f => {
    f.state.orgRole = 'member'
    f.state.label = 'Live team'
    const result = await executorPairingAuthority(f.prisma, {
      organizationId: f.organizationId, userId: f.userId, identity: f.identity,
    }, f.authority)
    assert.deepEqual(result.options.teams, [{ id: f.externalB, name: 'Live team', projectIds: [] }])
    assert.deepEqual(result.options.scopes, ['private'])
  }))

dbTest('machine pairing names retain local or external team references and refuse a withdrawn current team', async () =>
  withPairingAuthorityFixture(async f => {
    f.state.label = 'Current machine team'
    for (const pairingTeamId of [f.teamB.id, f.externalB]) {
      const executor = await f.prisma.executor.create({ data: {
        organizationId: f.organizationId, pairingOwnerUserId: f.userId, pairingTeamId,
        label: 'Fixture computer', scopeKind: 'private', status: 'offline',
      } })
      const names = await executorPairingNames(f.prisma, executor, f.authority)
      assert.deepEqual(names.team, { id: pairingTeamId, name: 'Current machine team' })
      assert.equal(names.organization.name, 'Current org')
      f.state.allowed = [f.externalA]
      await assert.rejects(executorPairingNames(f.prisma, executor, f.authority), denied)
      f.state.allowed = [f.externalB]
    }
  }))


dbTest('claim authority retains the admitted local team and prepares a fresh opaque read for each operation', async () =>
  withPairingAuthorityFixture(async f => {
    const first = await pairingAuthorityForActor(f.prisma, f.actor, f.authority)
    assert.equal(first.organizationId, f.organizationId)
    assert.equal(first.selectedTeamId, f.teamB.id)
    assert.equal(first.userId, f.userId)
    assert.deepEqual(first.uoaIdentity, f.identity)
    assert.equal(first.options.teams[0]?.id, f.externalB)
    assert.notEqual(first.selectedTeamId, first.options.teams[0]?.id)
    assert.ok(first.authorizationRead)
    const second = await pairingAuthorityForActor(f.prisma, f.actor, f.authority)
    assert.ok(second.authorizationRead)
    assert.notEqual(second.authorizationRead, first.authorizationRead)
    f.state.allowed = [f.externalA]
    await assert.rejects(pairingAuthorityForActor(f.prisma, f.actor, f.authority), denied)
    assert.equal(await f.prisma.executor.count({ where: { organizationId: f.organizationId } }), 0)
  }))
