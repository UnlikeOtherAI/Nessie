import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { UoaEntitlementAuthorizationError, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import {
  ExecutorPairingClaimRequestSchema, ExecutorPairingStartRequestSchema,
  type ExecutorPairingDecisionRequest,
} from '@nessie/schemas'
import {
  claimExecutorCodePairing, decideExecutorCodePairing, pollExecutorCodePairing,
  previewExecutorCodePairing, startExecutorCodePairing,
  claimExecutorConnection, recordExecutorDaemonChallenge,
  type PairingAudit, type PairingClaimAuthority, type PairingNames,
} from '../src/index.js'
import { canonicalExecutorPayload } from '../src/executor-canonical-json.js'
import { pairingCode, pairingCodeVerifier, pairingStartPayload, lockPairing } from '../src/executor-code-proof.js'
import { prepareExecutorAuthorizationReadForSubject } from '../src/executor-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const signature = (key: KeyObject, domain: string, payload: unknown) =>
  sign(null, Buffer.from(canonicalExecutorPayload(domain, payload)), key).toString('base64url')
const machine = (now = new Date(), replacesExecutorId?: string, previousKey?: KeyObject) => {
  const keys = generateKeyPairSync('ed25519')
  const descriptor = {
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'],
    platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 },
    supervisor: 'service', sandboxBackend: 'none', operationKeys: ['file.list'],
    localPolicyDigest: `sha256:${'1'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 1 },
  }
  const payload = {
    requestId: randomUUID(), timestamp: now.toISOString(), machineName: 'Pairing test machine',
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
    descriptor: { descriptor, signature: signature(keys.privateKey, 'nessie.executor.descriptor.v1', descriptor) },
    ...(replacesExecutorId ? { replacesExecutorId } : {}),
  }
  return { key: keys.privateKey, input: ExecutorPairingStartRequestSchema.parse({
    ...payload, signature: signature(keys.privateKey, 'nessie.executor.pairing.start.v1', payload),
    ...(previousKey ? { replacementSignature: signature(previousKey, 'nessie.executor.pairing.replace.v1', payload) } : {}),
  }) }
}

test('pairing codes are exactly eight decimal digits and keyed; leading zeroes survive', () => {
  let leadingZero = false
  for (let i = 0; i < 100; i += 1) {
    const code = pairingCode('test secret', String(i))
    assert.match(code, /^[0-9]{8}$/)
    leadingZero ||= code.startsWith('0')
    assert.notEqual(pairingCode('other secret', String(i)), code)
    assert.notEqual(pairingCodeVerifier('test secret', code), code)
  }
  assert.equal(leadingZero, true)
})

dbTest('a bound claim consumes current team authority after acquiring its pairing lock', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const subject = `pairing-subject-${randomUUID()}`
  const externalOrgId = `pairing-org-${randomUUID()}`
  const externalTeamId = `pairing-team-${randomUUID()}`
  const selectedTeamId = randomUUID()
  const secret = randomUUID()
  const previousEnvironment = { ...process.env }
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  const privateKeyPem = key.export({ format: 'pem', type: 'pkcs1' }).toString()
  const identity = { organizationId: externalOrgId, subject, teamId: externalTeamId, tokenVersion: 7 }
  const settings = {
    authBaseUrl: 'https://uoa.example.test', clientSecret: 'pairing-test',
    configUrl: 'https://nessie.example.test/config', kid: 'pairing-test', privateKeyPem,
    sourceDomain: 'nessie.example.test',
  }
  const liveDeps: ResolveLiveEntitlementsDeps = {
    settings,
    fetchImpl: async () => new Response(JSON.stringify({ org: {
      org_id: externalOrgId, org_role: 'member', teams: [externalTeamId],
      team_roles: { [externalTeamId]: 'member' },
    } }), { status: 200 }) as never,
    resolveHost: async () => ['93.184.216.34'] as never,
  }
  const events: string[] = []
  const audit: PairingAudit = async (_tx, event) => { events.push(event.action) }
  const pairingIds: string[] = []
  try {
    await prisma.user.create({ data: { id: userId, uoaSub: subject } })
    await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
    await prisma.productAccountLink.create({ data: {
      organizationId, userId, productSlug: 'nessie', status: 'linked', uoaSub: subject,
      uoaTokenVersion: identity.tokenVersion, activeOrgId: externalOrgId, activeTeamId: externalTeamId,
    } })
    const anchor = await prisma.project.create({ data: { organizationId, name: null } })
    await prisma.team.create({ data: {
      id: selectedTeamId, projectId: anchor.id, name: null,
      externalOrgId, externalTeamId,
    } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: selectedTeamId } })

    const prepare = async () => prepareExecutorAuthorizationReadForSubject(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, false, liveDeps)
    const start = async () => {
      const candidate = machine()
      pairingIds.push(candidate.input.requestId)
      return { candidate, started: await startExecutorCodePairing(prisma, secret, candidate.input, audit) }
    }
    const claimInput = (started: Awaited<ReturnType<typeof start>>['started'], teamId = externalTeamId) =>
      ExecutorPairingClaimRequestSchema.parse({
        code: started.code, fingerprint: started.fingerprint, label: 'Bound machine',
        scope: { kind: 'private', organizationId }, teamId,
      })

    const unavailablePairing = await start()
    const eventCountBeforeUnavailable = events.length
    await assert.rejects(prepareExecutorAuthorizationReadForSubject(prisma, {
      organizationId, userId, uoaIdentity: identity,
    }, false, { ...liveDeps, fetchImpl: async () => new Response('unavailable', { status: 503 }) as never }),
    (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 0,
      'a directory outage is refused before claim mutation')
    assert.equal(events.length, eventCountBeforeUnavailable)
    assert.equal((await prisma.executorPairingCode.findUniqueOrThrow({
      where: { id: unavailablePairing.started.pairingId },
    })).claimedAt, null)
    const authorityFor = async (): Promise<PairingClaimAuthority> => {
      const authorizationRead = await prepare()
      assert.ok(authorizationRead)
      return {
        organizationId, selectedTeamId, userId, uoaIdentity: identity, authorizationRead,
        projectIds: [], options: {
          organization: { id: organizationId, name: 'Current organisation' },
          teams: [{ id: externalTeamId, name: 'Current team', projectIds: [] }], scopes: ['private'],
        },
      }
    }
    const current = await start()
    const confirmed = await claimExecutorCodePairing(
      prisma, secret, claimInput(current.started), await authorityFor(), audit,
    )
    assert.equal(confirmed.status, 'confirmed')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 1)

    const mismatched = await start()
    const beforeMismatch = await prisma.executor.count({ where: { organizationId } })
    await assert.rejects(claimExecutorCodePairing(
      prisma, secret, claimInput(mismatched.started, `other-${externalTeamId}`), await authorityFor(), audit,
    ), (error: unknown) => error instanceof Error && 'code' in error
      && error.code === 'SCOPE_ENTITLEMENT_DENIED')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), beforeMismatch)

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

    const delayed = await start()
    const staleAuthority = await authorityFor()
    let releaseLock!: () => void
    let acquiredLock!: () => void
    const lockHeld = new Promise<void>((resolve) => { acquiredLock = resolve })
    const continueClaim = new Promise<void>((resolve) => { releaseLock = resolve })
    const holder = prisma.$transaction(async (tx) => {
      await lockPairing(tx, delayed.started.pairingId)
      acquiredLock()
      await continueClaim
    })
    await lockHeld
    try {
      const before = await prisma.executor.count({ where: { organizationId } })
      const eventCount = events.length
      const pendingClaim = claimExecutorCodePairing(
        prisma, secret, claimInput(delayed.started), staleAuthority, audit,
      )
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
    }
  } finally {
    await prisma.executorPairingCode.deleteMany({ where: { id: { in: pairingIds } } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
    for (const name of Object.keys(process.env)) if (!(name in previousEnvironment)) delete process.env[name]
    Object.assign(process.env, previousEnvironment)
  }
})

dbTest('a code binds one machine, and the one claim on it activates that machine with no consent there', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const selectedTeamId = randomUUID()
  const pairingIds: string[] = []
  const secret = randomUUID()
  const events: string[] = []
  const audit: PairingAudit = async (_tx, event) => { events.push(event.action) }
  const authority: PairingClaimAuthority = {
    organizationId, selectedTeamId, userId, authorizationRead: null, projectIds: [], options: {
      organization: { id: organizationId, name: 'Test organisation' }, teams: [], scopes: ['private'],
    },
  }
  const names: PairingNames = async () => ({ organization: authority.options.organization, team: null })
  const revokedNames: PairingNames = async () => { throw new Error('Live membership revoked') }
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Pairing security test' } })
    await prisma.user.create({ data: { id: userId, displayName: 'Pairing tester', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const anchor = await prisma.project.create({ data: { organizationId, name: 'Pairing team anchor' } })
    await prisma.team.create({ data: { id: selectedTeamId, projectId: anchor.id, name: 'Selected team' } })
    await prisma.teamMember.create({ data: { teamId: selectedTeamId, userId, role: 'member' } })
    const first = machine()
    pairingIds.push(first.input.requestId)
    await assert.rejects(startExecutorCodePairing(prisma, secret, {
      ...first.input, machineName: 'Substituted machine',
    }, audit), /proof is invalid/)
    const started = await startExecutorCodePairing(prisma, secret, first.input, audit)
    assert.deepEqual(await startExecutorCodePairing(prisma, secret, first.input, audit), started)
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 0)
    const pollPayload = { pairingId: started.pairingId, timestamp: new Date().toISOString() }
    const poll = { ...pollPayload, signature: signature(first.key, 'nessie.executor.pairing.poll.v1', pollPayload) }
    assert.equal((await pollExecutorCodePairing(prisma, poll, names)).status, 'waiting')
    const preview = await previewExecutorCodePairing(prisma, secret, started.code)
    assert.equal(preview.fingerprint, started.fingerprint)
    const claimInput = ExecutorPairingClaimRequestSchema.parse({
      code: started.code, fingerprint: started.fingerprint, label: 'My workstation',
      scope: { kind: 'private', organizationId }, teamId: null,
    })
    await assert.rejects(claimExecutorCodePairing(prisma, secret, {
      ...claimInput, fingerprint: `sha256:${'f'.repeat(64)}`,
    }, authority, audit), /fingerprint/)
    const claims = await Promise.allSettled([
      claimExecutorCodePairing(prisma, secret, claimInput, authority, audit),
      claimExecutorCodePairing(prisma, secret, { ...claimInput, label: 'Other workstation' }, authority, audit),
    ])
    assert.equal(claims.filter((result) => result.status === 'fulfilled').length, 1,
      claims.flatMap((result) => result.status === 'rejected' ? [String(result.reason)] : []).join('\n'))
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 1)

    // The claim activated the executor: the machine's key is bound and the row
    // waits, offline, for the daemon's first signed connection.
    const executor = await prisma.executor.findFirstOrThrow({ where: { organizationId } })
    assert.equal(executor.status, 'offline')
    assert.equal(executor.machinePublicKey, first.input.machinePublicKey)
    assert.equal(executor.machineKeyFingerprint, started.fingerprint)
    assert.ok((await prisma.executorPairingCode.findUniqueOrThrow({ where: { id: started.pairingId } })).confirmedAt)
    assert.deepEqual(events, ['executor.pairing.claimed', 'executor.pairing.confirmed'])
    const retriedClaim = await claimExecutorCodePairing(prisma, secret, {
      ...claimInput, label: executor.label,
    }, authority, audit)
    assert.deepEqual(retriedClaim, { executorId: executor.id, pairingId: started.pairingId, status: 'confirmed' })
    await assert.rejects(claimExecutorCodePairing(prisma, secret, { ...claimInput, label: executor.label }, {
      ...authority, userId: randomUUID(),
    }, audit), /no longer available/)
    assert.equal(events.length, 2)
    await assert.rejects(previewExecutorCodePairing(prisma, secret, started.code), /no longer available/)

    // The machine's next poll says `confirmed`, with names resolved live.
    const attacker = machine()
    await assert.rejects(pollExecutorCodePairing(prisma, {
      ...pollPayload, signature: signature(attacker.key, 'nessie.executor.pairing.poll.v1', pollPayload),
    }, names), /proof is invalid/)
    const confirmedPoll = await pollExecutorCodePairing(prisma, poll, names)
    assert.equal(confirmedPoll.status, 'confirmed')
    assert.equal(confirmedPoll.claim?.executorId, executor.id)
    assert.equal(confirmedPoll.claim?.organization.name, 'Test organisation')
    await assert.rejects(pollExecutorCodePairing(prisma, poll, revokedNames), /membership revoked/)

    // A released client still confirms after a claim; it is answered, idempotently.
    assert.ok(confirmedPoll.claim)
    const decisionPayload = { ...pollPayload, executorId: executor.id, claimDigest: confirmedPoll.claim.claimDigest }
    const decision: ExecutorPairingDecisionRequest = {
      ...decisionPayload, signature: signature(first.key, 'nessie.executor.pairing.confirm.v1', decisionPayload),
    }
    await assert.rejects(decideExecutorCodePairing(prisma, {
      ...decision, claimDigest: `sha256:${'f'.repeat(64)}`,
    }, 'confirm', names, audit), /proof is invalid/)
    const otherDigestPayload = { ...decisionPayload, claimDigest: `sha256:${'f'.repeat(64)}` }
    await assert.rejects(decideExecutorCodePairing(prisma, {
      ...otherDigestPayload, signature: signature(first.key, 'nessie.executor.pairing.confirm.v1', otherDigestPayload),
    }, 'confirm', names, audit), /no longer available/)
    await assert.rejects(decideExecutorCodePairing(prisma, decision, 'confirm', revokedNames, audit), /membership revoked/)
    const confirmed = await decideExecutorCodePairing(prisma, decision, 'confirm', names, audit)
    assert.deepEqual(confirmed, { response: confirmedPoll, changedExecutorId: null })
    assert.deepEqual(await decideExecutorCodePairing(prisma, decision, 'confirm', names, audit), confirmed)
    assert.equal(events.length, 2)
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: executor.id } })).status, 'offline')

    const challenge = randomUUID()
    await recordExecutorDaemonChallenge(prisma, {
      executorId: executor.id, challenge, expiresAt: new Date(Date.now() + 60_000),
    })
    const daemonClaim = { executorId: executor.id, challenge }
    const connected = await claimExecutorConnection(prisma, {
      ...daemonClaim, signature: signature(first.key, 'nessie.executor.daemon.claim.v1', daemonClaim),
    })
    assert.equal(connected.status, 'online')

    // The same key can never be bound to a second executor row.
    const collisionCode = '12345678'
    const collisionId = randomUUID()
    pairingIds.push(collisionId)
    await prisma.executorPairingCode.create({ data: {
      id: collisionId, codeVerifier: pairingCodeVerifier(secret, collisionCode), requestDigest: 'key collision',
      machineName: 'Same key', machinePublicKey: first.input.machinePublicKey, fingerprint: started.fingerprint,
      descriptor: first.input.descriptor, expiresAt: new Date(Date.now() + 60_000),
    } })
    await assert.rejects(claimExecutorCodePairing(prisma, secret, {
      ...claimInput, code: collisionCode,
    }, authority, audit), /no longer available/)
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 1)

    const replacement = machine(new Date(), executor.id, first.key)
    pairingIds.push(replacement.input.requestId)
    const badPayload = pairingStartPayload(replacement.input)
    await assert.rejects(startExecutorCodePairing(prisma, secret, {
      ...replacement.input,
      replacementSignature: signature(attacker.key, 'nessie.executor.pairing.replace.v1', badPayload),
    }, audit), /proof is invalid/)
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: executor.id } })).status, 'online')
    const next = await startExecutorCodePairing(prisma, secret, replacement.input, audit)
    const retired = await prisma.executor.findUniqueOrThrow({ where: { id: executor.id } })
    assert.equal(retired.status, 'revoked')
    assert.equal(retired.activeConnectionEpoch, BigInt(connected.connectionEpoch) + 1n)
    const retiredPollPayload = { pairingId: started.pairingId, timestamp: new Date().toISOString() }
    const retiredPoll = await pollExecutorCodePairing(prisma, {
      ...retiredPollPayload, signature: signature(first.key, 'nessie.executor.pairing.poll.v1', retiredPollPayload),
    }, names)
    assert.equal(retiredPoll.status, 'rejected')
    assert.equal(retiredPoll.claim, undefined)
    await assert.rejects(decideExecutorCodePairing(prisma, decision, 'confirm', names, audit), /no longer available/)
    await startExecutorCodePairing(prisma, secret, replacement.input, audit)
    assert.equal(events.filter((event) => event === 'executor.pairing.replaced').length, 1)
    const cancelPayload = { pairingId: next.pairingId, timestamp: new Date().toISOString() }
    const cancelled = await decideExecutorCodePairing(prisma, {
      ...cancelPayload, signature: signature(replacement.key, 'nessie.executor.pairing.cancel.v1', cancelPayload),
    }, 'cancel', names, audit)
    assert.deepEqual([cancelled.response.status, cancelled.changedExecutorId], ['rejected', null])
    await assert.rejects(previewExecutorCodePairing(prisma, secret, next.code), /no longer available/)

    const past = new Date(Date.now() - 601_000)
    const expiredMachine = machine(past)
    pairingIds.push(expiredMachine.input.requestId)
    const expired = await startExecutorCodePairing(prisma, secret, expiredMachine.input, audit, past)
    const expiredRetryPayload = { ...pairingStartPayload(expiredMachine.input), timestamp: new Date().toISOString() }
    const expiredRetry = { ...expiredRetryPayload,
      signature: signature(expiredMachine.key, 'nessie.executor.pairing.start.v1', expiredRetryPayload),
    }
    assert.deepEqual(await startExecutorCodePairing(prisma, secret, expiredRetry, audit), expired)
    await assert.rejects(previewExecutorCodePairing(prisma, secret, expired.code), /no longer available/)
    await assert.rejects(claimExecutorCodePairing(prisma, secret, {
      ...claimInput, code: expired.code, fingerprint: expired.fingerprint,
    }, authority, audit), /no longer available/)
    const expiredCancelPayload = { pairingId: expired.pairingId, timestamp: new Date().toISOString() }
    const expiredCancel = { ...expiredCancelPayload,
      signature: signature(expiredMachine.key, 'nessie.executor.pairing.cancel.v1', expiredCancelPayload),
    }
    assert.equal((await decideExecutorCodePairing(prisma, expiredCancel, 'cancel', names, audit)).response.status,
      'rejected')
    assert.equal((await decideExecutorCodePairing(prisma, expiredCancel, 'cancel', names, audit)).response.status,
      'rejected')
    assert.deepEqual(await startExecutorCodePairing(prisma, secret, expiredRetry, audit), expired)

    // Force the first derivation to collide; mint must choose another code and
    // response-loss retry must recover that choice, not get stuck forever.
    const collision = machine()
    const occupyingId = randomUUID()
    pairingIds.push(collision.input.requestId, occupyingId)
    const occupiedCode = pairingCode(secret, collision.input.requestId)
    await prisma.executorPairingCode.create({ data: {
      id: occupyingId, codeVerifier: pairingCodeVerifier(secret, occupiedCode), requestDigest: 'test collision',
      machineName: 'Other machine', machinePublicKey: 'unclaimed', fingerprint: 'unclaimed',
      descriptor: {}, expiresAt: past,
    } })
    const resolvedCollision = await startExecutorCodePairing(prisma, secret, collision.input, audit)
    assert.notEqual(resolvedCollision.code, occupiedCode)
    assert.deepEqual(await startExecutorCodePairing(prisma, secret, collision.input, audit), resolvedCollision)
  } finally {
    await prisma.executorPairingCode.deleteMany({ where: { id: { in: pairingIds } } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId, userId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})

dbTest('a machine that says no after the claim revokes the executor the claim created', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const selectedTeamId = randomUUID()
  const secret = randomUUID()
  const events: string[] = []
  const audit: PairingAudit = async (_tx, event) => { events.push(event.action) }
  const authority: PairingClaimAuthority = {
    organizationId, selectedTeamId, userId, authorizationRead: null, projectIds: [], options: {
      organization: { id: organizationId, name: 'Refusing organisation' }, teams: [], scopes: ['private'],
    },
  }
  const names: PairingNames = async () => ({ organization: authority.options.organization, team: null })
  const computers = [machine(), machine()]
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Pairing refusal test' } })
    await prisma.user.create({ data: { id: userId, displayName: 'Refusal tester', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const anchor = await prisma.project.create({ data: { organizationId, name: 'Refusal team anchor' } })
    await prisma.team.create({ data: { id: selectedTeamId, projectId: anchor.id, name: 'Selected team' } })
    await prisma.teamMember.create({ data: { teamId: selectedTeamId, userId, role: 'member' } })
    for (const [index, computer] of computers.entries()) {
      const started = await startExecutorCodePairing(prisma, secret, computer.input, audit)
      const { executorId } = await claimExecutorCodePairing(prisma, secret, ExecutorPairingClaimRequestSchema.parse({
        code: started.code, fingerprint: started.fingerprint, label: `Laptop ${index}`,
        scope: { kind: 'private', organizationId }, teamId: null,
      }), authority, audit)
      const pollPayload = { pairingId: started.pairingId, timestamp: new Date().toISOString() }
      const poll = { ...pollPayload, signature: signature(computer.key, 'nessie.executor.pairing.poll.v1', pollPayload) }
      const { claim } = await pollExecutorCodePairing(prisma, poll, names)
      assert.ok(claim)
      // `reject` names the claim it refuses; `cancel` closes whatever the code became.
      const decided = index === 0
        ? { ...pollPayload, executorId, claimDigest: claim.claimDigest }
        : pollPayload
      const action = index === 0 ? 'reject' : 'cancel'
      const refused = { ...decided, signature: signature(computer.key, `nessie.executor.pairing.${action}.v1`, decided) }
      const result = await decideExecutorCodePairing(prisma, refused, action, names, audit)
      assert.deepEqual([result.response.status, result.changedExecutorId], ['rejected', executorId])
      assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: executorId } })).status, 'revoked')
      assert.equal((await pollExecutorCodePairing(prisma, poll, names)).status, 'rejected')
      const again = await decideExecutorCodePairing(prisma, refused, action, names, audit)
      assert.deepEqual([again.response.status, again.changedExecutorId], ['rejected', null])
    }
    assert.equal(events.filter((event) => event === 'executor.pairing.rejected').length, 2)
  } finally {
    await prisma.executorPairingCode.deleteMany({ where: { id: { in: computers.map((c) => c.input.requestId) } } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId, userId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
