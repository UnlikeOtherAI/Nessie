import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { UoaEntitlementAuthorizationError, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { ExecutorPairingClaimRequestSchema, ExecutorPairingStartRequestSchema } from '@nessie/schemas'
import { claimExecutorCodePairing, startExecutorCodePairing, type PairingAudit, type PairingClaimAuthority } from '../src/index.js'
import { canonicalExecutorPayload } from '../src/executor-canonical-json.js'
import { lockPairing } from '../src/executor-code-proof.js'
import { prepareExecutorAuthorizationReadForSubject } from '../src/executor-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const signature = (key: KeyObject, domain: string, payload: unknown) =>
  sign(null, Buffer.from(canonicalExecutorPayload(domain, payload)), key).toString('base64url')
const machine = () => {
  const keys = generateKeyPairSync('ed25519')
  const descriptor = {
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'],
    platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 },
    supervisor: 'service', sandboxBackend: 'none', operationKeys: ['file.list'],
    localPolicyDigest: `sha256:${'1'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 1 },
  }
  const payload = {
    requestId: randomUUID(), timestamp: new Date().toISOString(), machineName: 'Pairing test machine',
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
    descriptor: { descriptor, signature: signature(keys.privateKey, 'nessie.executor.descriptor.v1', descriptor) },
  }
  return { input: ExecutorPairingStartRequestSchema.parse({
    ...payload, signature: signature(keys.privateKey, 'nessie.executor.pairing.start.v1', payload),
  }) }
}
dbTest('a bound claim uses the selected team beyond the identity context team', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const foreignOrganizationId = randomUUID()
  const foreignUserId = randomUUID()
  const subject = `pairing-subject-${randomUUID()}`
  const foreignSubject = `pairing-subject-${randomUUID()}`
  const externalOrgId = `pairing-org-${randomUUID()}`
  const foreignExternalOrgId = `pairing-org-${randomUUID()}`
  const externalTeamId = `pairing-team-${randomUUID()}`
  const otherExternalTeamId = `pairing-team-${randomUUID()}`
  const ambientTeamId = randomUUID()
  const selectedTeamId = randomUUID()
  const secret = randomUUID()
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  const privateKeyPem = key.export({ format: 'pem', type: 'pkcs1' }).toString()
  const identity = { organizationId: externalOrgId, subject, teamId: externalTeamId, tokenVersion: 7 }
  const settings = {
    authBaseUrl: 'https://uoa.example.test', clientSecret: 'pairing-test',
    configUrl: 'https://nessie.example.test/config', kid: 'pairing-test', privateKeyPem,
    sourceDomain: 'nessie.example.test',
  }
  const settingEnvironment = {
    UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl,
    UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
    UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_BASE_URL: settings.authBaseUrl,
  } as const
  const previousEnvironment = Object.fromEntries(
    Object.keys(settingEnvironment).map((key) => [key, process.env[key]]),
  )
  Object.assign(process.env, settingEnvironment)
  const liveDeps: ResolveLiveEntitlementsDeps = {
    settings,
    fetchImpl: async () => new Response(JSON.stringify({ org: {
      org_id: externalOrgId, org_role: 'member', teams: [externalTeamId, otherExternalTeamId],
      team_roles: { [externalTeamId]: 'member', [otherExternalTeamId]: 'member' },
    } }), { status: 200 }),
    resolveHost: async () => ['93.184.216.34'],
  }
  const events: string[] = []
  const audit: PairingAudit = async (_tx, event) => { events.push(event.action) }
  const pairingIds: string[] = []
  const agentIds: string[] = []
  const waitForAdvisoryLockWaiter = async (blockingPid: number) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const waiters = await prisma.$queryRaw<Array<{ pid: number }>>(Prisma.sql`
        SELECT pid FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND wait_event = 'advisory'
          AND query LIKE '%pg_advisory_xact_lock%'
          AND pid <> pg_backend_pid()
          AND ${blockingPid} = ANY(pg_blocking_pids(pid))
      `)
      if (waiters.length > 0) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.fail('claim did not reach the held advisory lock')
  }
  try {
    await prisma.user.create({ data: { id: userId, uoaSub: subject } })
    await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
    await prisma.user.create({ data: { id: foreignUserId, uoaSub: foreignSubject } })
    await prisma.organization.create({ data: {
      id: foreignOrganizationId, externalOrgId: foreignExternalOrgId, name: null,
    } })
    await prisma.organizationPrincipal.create({ data: {
      organizationId: foreignOrganizationId, userId: foreignUserId, uoaSub: foreignSubject,
    } })
    await prisma.productAccountLink.create({ data: {
      organizationId, userId, productSlug: 'nessie', status: 'linked', uoaSub: subject,
      uoaTokenVersion: identity.tokenVersion, activeOrgId: externalOrgId, activeTeamId: externalTeamId,
    } })
    const anchor = await prisma.project.create({ data: { organizationId, name: null } })
    const otherAnchor = await prisma.project.create({ data: { organizationId, name: null } })
    await prisma.team.create({ data: {
      id: ambientTeamId, projectId: anchor.id, name: null,
      externalOrgId, externalTeamId,
    } })
    await prisma.team.create({ data: {
      id: selectedTeamId, projectId: otherAnchor.id, name: null,
      externalOrgId, externalTeamId: otherExternalTeamId,
    } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: ambientTeamId } })
    await prisma.project.update({ where: { id: otherAnchor.id }, data: { teamId: selectedTeamId } })

    const prepare = async (deps = liveDeps) => prepareExecutorAuthorizationReadForSubject(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, false, deps)
  const start = async () => {
      const candidate = machine()
      const started = await startExecutorCodePairing(prisma, secret, candidate.input, audit)
      pairingIds.push(started.pairingId)
      return { candidate, started }
    }
    const claimInput = (started: Awaited<ReturnType<typeof start>>['started'], teamId = otherExternalTeamId) =>
      ExecutorPairingClaimRequestSchema.parse({
        code: started.code, fingerprint: started.fingerprint, label: 'Bound machine',
        scope: { kind: 'private', organizationId }, teamId,
      })

    const unavailablePairing = await start()
    const eventCountBeforeUnavailable = events.length
    await assert.rejects(prepareExecutorAuthorizationReadForSubject(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, false, { ...liveDeps, fetchImpl: async () => new Response('unavailable', { status: 503 }) }),
    (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 0,
      'a directory outage is refused before claim mutation')
    assert.equal(events.length, eventCountBeforeUnavailable)
    assert.equal((await prisma.executorPairingCode.findUniqueOrThrow({
      where: { id: unavailablePairing.started.pairingId },
    })).claimedAt, null)
    const authorityFor = async (deps = liveDeps): Promise<PairingClaimAuthority> => {
      const authorizationRead = await prepare(deps)
      assert.ok(authorizationRead)
      return {
        organizationId, selectedTeamId, userId, uoaIdentity: identity, authorizationRead,
        projectIds: [], options: {
          organization: { id: organizationId, name: 'Current organisation' },
          teams: [
            { id: externalTeamId, name: 'Current team', projectIds: [] },
            { id: otherExternalTeamId, name: 'Other permitted team', projectIds: [] },
          ], scopes: ['private'],
        },
      }
    }
    const missingReceipt = await start()
    const incompleteAuthority = await authorityFor()
    Reflect.deleteProperty(incompleteAuthority, 'authorizationRead')
    const eventsBeforeMissingReceipt = events.length
    await assert.rejects(claimExecutorCodePairing(
      prisma, secret, claimInput(missingReceipt.started), incompleteAuthority, audit,
    ), (error: unknown) => error instanceof Error
      && error.message === 'EXECUTOR_PAIRING_AUTHORIZATION_READ_REQUIRED')
    assert.equal(events.length, eventsBeforeMissingReceipt)
    assert.equal((await prisma.executorPairingCode.findUniqueOrThrow({
      where: { id: missingReceipt.started.pairingId },
    })).claimedAt, null)
    const current = await start()
    const confirmed = await claimExecutorCodePairing(
      prisma, secret, claimInput(current.started), await authorityFor(), audit,
    )
    assert.equal(confirmed.status, 'confirmed')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 1)
    const agentId = randomUUID()
    agentIds.push(agentId)
    await prisma.agent.create({ data: { id: agentId, organizationId, name: 'Guard test agent' } })
    await prisma.executorAgentOperationGrant.create({ data: {
      executorId: confirmed.executorId, agentId, operationKey: 'file.list', state: 'allowed',
      authorizationRevision: 1, updatedByUserId: userId,
    } })
    await assert.rejects(prisma.executorAgentOperationGrant.create({ data: {
      executorId: confirmed.executorId, agentId, operationKey: 'file.read', state: 'allowed',
      authorizationRevision: 1, updatedByUserId: foreignUserId,
    } }), (error: unknown) => error instanceof Error
      && error.message.includes('executor operation grants must be changed by an organization user'))
    assert.equal(await prisma.executorAgentOperationGrant.count({
      where: { executorId: confirmed.executorId, agentId, operationKey: 'file.read' },
    }), 0)
    await assert.rejects(prisma.executorPrivateAssignment.create({ data: {
      executorId: confirmed.executorId, principalKind: 'user', userId: foreignUserId, role: 'viewer',
    } }), (error: unknown) => error instanceof Error
      && error.message.includes('private executor user must belong to its organization'))
    assert.equal(await prisma.executorPrivateAssignment.count({
      where: { executorId: confirmed.executorId, userId: foreignUserId },
    }), 0)

    const mismatched = await start()
    const beforeMismatch = await prisma.executor.count({ where: { organizationId } })
    await assert.rejects(claimExecutorCodePairing(
      prisma, secret, claimInput(mismatched.started, externalTeamId), await authorityFor(), audit,
    ), (error: unknown) => error instanceof Error && 'code' in error
      && error.code === 'SCOPE_ENTITLEMENT_DENIED')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), beforeMismatch)

    const revoked = await start()
    const revokedDeps: ResolveLiveEntitlementsDeps = {
      ...liveDeps,
      fetchImpl: async () => new Response(JSON.stringify({ org: {
        org_id: externalOrgId, org_role: 'member', teams: [externalTeamId],
        team_roles: { [externalTeamId]: 'member' },
      } }), { status: 200 }),
    }
    const beforeRevoked = await prisma.executor.count({ where: { organizationId } })
    await assert.rejects(claimExecutorCodePairing(
      prisma, secret, claimInput(revoked.started), await authorityFor(revokedDeps), audit,
    ), (error: unknown) => error instanceof Error && 'code' in error
      && error.code === 'SCOPE_ENTITLEMENT_DENIED')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), beforeRevoked)
    assert.equal((await prisma.executorPairingCode.findUniqueOrThrow({
      where: { id: revoked.started.pairingId },
    })).claimedAt, null)

    const expired = await start()
    const expiredAuthority = await authorityFor()
    await new Promise((resolve) => setTimeout(resolve, 1_050))
    const beforeExpired = await prisma.executor.count({ where: { organizationId } })
    const eventCountBeforeExpired = events.length
    await assert.rejects(claimExecutorCodePairing(
      prisma, secret, claimInput(expired.started), expiredAuthority, audit,
    ), (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), beforeExpired)
    assert.equal(events.length, eventCountBeforeExpired)
    assert.equal((await prisma.executorPairingCode.findUniqueOrThrow({
      where: { id: expired.started.pairingId },
    })).claimedAt, null)

    for (const blockedLock of ['pairing', 'machine-key'] as const) {
      await prisma.productAccountLink.update({
        where: { organizationId_userId_productSlug: { organizationId, userId, productSlug: 'nessie' } },
        data: { uoaTokenVersion: identity.tokenVersion },
      })
      const delayed = await start()
      const staleAuthority = await authorityFor()
      let releaseLock!: () => void
      let acquiredLock!: () => void
      let holderPid: number | undefined
      const lockHeld = new Promise<void>((resolve) => { acquiredLock = resolve })
      const continueClaim = new Promise<void>((resolve) => { releaseLock = resolve })
      const holder = prisma.$transaction(async (tx) => {
        const [backend] = await tx.$queryRaw<Array<{ pid: number }>>(Prisma.sql`SELECT pg_backend_pid() AS pid`)
        holderPid = backend?.pid
        assert.ok(holderPid)
        if (blockedLock === 'pairing') await lockPairing(tx, delayed.started.pairingId)
        else await tx.$executeRaw(Prisma.sql`
          SELECT pg_advisory_xact_lock(hashtextextended(${`executor-key:${delayed.started.fingerprint}`}, 0))
        `)
        acquiredLock()
        await continueClaim
      })
      await lockHeld
      let pendingClaim: Promise<unknown> | undefined
      try {
        const before = await prisma.executor.count({ where: { organizationId } })
        const eventCount = events.length
        pendingClaim = claimExecutorCodePairing(
          prisma, secret, claimInput(delayed.started), staleAuthority, audit,
        )
        assert.ok(holderPid)
        await waitForAdvisoryLockWaiter(holderPid)
        await prisma.productAccountLink.update({
          where: { organizationId_userId_productSlug: { organizationId, userId, productSlug: 'nessie' } },
          data: { uoaTokenVersion: identity.tokenVersion + 1 },
        })
        releaseLock()
        await assert.rejects(pendingClaim, (error: unknown) => error instanceof Error
          && 'code' in error && error.code === 'SCOPE_ENTITLEMENT_DENIED')
        await holder
        assert.equal(await prisma.executor.count({ where: { organizationId } }), before)
        assert.equal(events.length, eventCount, 'stale authority creates no audit success')
        const delayedPairing = await prisma.executorPairingCode.findUniqueOrThrow({
          where: { id: delayed.started.pairingId },
        })
        assert.equal(delayedPairing.claimedAt, null)
        assert.equal(await prisma.executorPrivateAssignment.count({
          where: { executorId: confirmed.executorId, userId },
        }), 1)
      } finally {
        releaseLock()
        await holder
        await pendingClaim?.catch(() => undefined)
      }
    }
  } finally {
    try {
      await prisma.executorPairingCode.deleteMany({ where: { id: { in: pairingIds } } })
      await prisma.executorAgentOperationGrant.deleteMany({ where: { agentId: { in: agentIds } } })
      await prisma.agent.deleteMany({ where: { id: { in: agentIds } } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.organization.deleteMany({ where: { id: foreignOrganizationId } })
      await prisma.user.deleteMany({ where: { id: userId } })
      await prisma.user.deleteMany({ where: { id: foreignUserId } })
    } finally {
      for (const key of Object.keys(settingEnvironment)) {
        const previous = previousEnvironment[key]
        if (previous === undefined) delete process.env[key]
        else process.env[key] = previous
      }
      await prisma.$disconnect()
    }
  }
})
