import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing,
  prepareActorHumanAuthority, preparePrivateTicketOwnerGrant, carryPrivateTicketOwnerGrant,
  preparePrivateTicketComputerOwner, captureHumanAuthorityReference } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { bindExecutorCandidateBundleInTransaction } from '../src/executor-binding.js'
import { assertExecutorCommandBindingCurrent } from '../src/executor-command-fence.js'
import { resolveExecutorAvailabilityCandidates } from '../src/executor-availability-resolution.js'
import { executorCodingSessionOwnerKey, assertExecutorMcpCallPayload } from '../src/executor-coding-session-owner.js'
import { takeExecutorCodingSessionClosesInTransaction } from '../src/executor-coding-session-closes.js'
import { revokeCapturedUoaCredentials } from '../../runtime/src/uoa-revocation-credentials.js'
import { bindChatExecutors } from '../src/executor-chat-binding.js'
import { bindTicketExecutors } from '../src/executor-ticket-binding.js'
import { createRun, postMessage, jobFor, leaseTestPrisma, seedLeaseWorld, LOCAL_APPS } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'native-withdrawal-isolated-fixture-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

dbTest('native binding and delivery use original custody without membership mirrors or HTTP under locks', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const proofIds: string[] = []
  let locked = false
  try {
    const orgId = randomUUID(), subject = randomUUID(), externalTeamId = randomUUID()
    const teamId = world.holderContext.tenant.teamId!
    await prisma.organization.update({ where: { id: world.organizationId },
      data: { externalOrgId: orgId, name: null } })
    await prisma.team.update({ where: { id: teamId }, data: { externalOrgId: orgId, externalTeamId, name: null } })
    await prisma.user.updateMany({ where: { id: { in: [world.holderId, world.adminId, world.memberId] } },
      data: { email: null, displayName: null } })
    await prisma.user.update({ where: { id: world.holderId }, data: { uoaSub: subject } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: world.organizationId } })
    const allowedTeams = [externalTeamId]
    const admission = createUoaHumanAdmission(prisma, { settings,
      assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (url: URL) => {
        assert.equal(locked, false, 'authority transport cannot run under effect locks')
        return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
          ok: true, active: true, assurance_id: 'native-proof', method: 'sso', policy_generation: 1,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          recheck_by: new Date(Date.now() + 60_000).toISOString(),
        } : { org: { org_id: orgId, org_role: 'member', teams: allowedTeams,
          team_roles: Object.fromEntries(allowedTeams.map(id => [id, 'member'])) } }), { status: 200 })
      } })
    const identity = async (proofTeam = externalTeamId) => {
      const id = randomUUID(); proofIds.push(id)
      await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: 'native-proof', subject,
        organizationId: orgId, teamId: proofTeam, clientDomain: settings.sourceDomain,
        tokenVersion: 1, expiresAt: new Date(Date.now() + 600_000),
        ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `ref-${id}`) } })
      return { subject, organizationId: orgId, teamId: proofTeam, tokenVersion: 1, assuranceCredentialId: id }
    }
    const oldProof = await identity(), replacementProof = await identity()
    const original = (await prepareActorHumanAuthority(admission,
      world.contextFor(world.holderId, { uoaIdentity: oldProof }))).actorContext!
    const replacement = (await prepareActorHumanAuthority(admission,
      world.contextFor(world.holderId, { uoaIdentity: replacementProof }))).actorContext!
    assert.ok(original); assert.ok(replacement)
    const message = await postMessage(world, {})
    const run = await createRun(world, { triggerMessageId: message.id })
    const availability = await resolveExecutorAvailabilityCandidates(prisma, original, {
      agentId: world.agentId, operationKeys: LOCAL_APPS, executorId: world.executorId })
    assert.equal(availability.candidates.length, 1)
    const bindings = await prisma.$transaction(async tx => {
      locked = true
      try { return await bindExecutorCandidateBundleInTransaction(tx, { actorUserId: world.holderId,
        actorContext: original, candidateHandle: availability.candidates[0]!.handle,
        operationKeys: LOCAL_APPS, runId: run.id }) } finally { locked = false }
    })
    const binding = bindings.find(row => row.operationKey === 'mcp.call')!
    const check = (actorContext = original) => prisma.$transaction(async tx => {
      locked = true
      try { return await assertExecutorCommandBindingCurrent(tx, binding.bindingId, { actorContext }) }
      finally { locked = false }
    })
    await check()
    const siblingProject = await prisma.project.create({ data: { organizationId: world.organizationId,
      name: 'Other selected scope' } })
    const sibling = await prisma.team.create({ data: { projectId: siblingProject.id,
      externalOrgId: orgId, externalTeamId: randomUUID() } })
    await assert.rejects(prisma.executor.update({ where: { id: world.executorId },
      data: { pairingTeamId: sibling.id } }), /new executor pairing/)
    allowedTeams.push(sibling.externalTeamId!)
    const siblingProof = await identity(sibling.externalTeamId!)
    const siblingActor = (await prepareActorHumanAuthority(admission, { ...world.contextFor(world.holderId,
      { uoaIdentity: siblingProof }), tenant: { organizationId: world.organizationId, teamId: sibling.id },
    })).actorContext
    assert.ok(siblingActor, 'a valid sibling-team proof remains independently healthy')
    const anotherChoice = await resolveExecutorAvailabilityCandidates(prisma, original, {
      agentId: world.agentId, operationKeys: LOCAL_APPS, executorId: world.executorId })
    const siblingRun = await createRun(world, { triggerMessageId: message.id })
    await assert.rejects(prisma.$transaction(tx => bindExecutorCandidateBundleInTransaction(tx, {
      actorUserId: world.holderId, actorContext: siblingActor,
      candidateHandle: anotherChoice.candidates[0]!.handle, operationKeys: LOCAL_APPS, runId: siblingRun.id })))
    await assert.rejects(prisma.executorBinding.update({ where: { id: binding.bindingId },
      data: { codingSessionOwnerKey: null } }), /namespace is immutable/)
    await assert.rejects(check(replacement), /original sign-in proof/)
    const key = executorCodingSessionOwnerKey(world.executorId, { actorUserId: world.holderId, agentId: world.agentId })
    const close = await prisma.executorCodingSessionCloseRequest.create({ data: { executorId: world.executorId,
      ownerKey: key, reason: 'access_revoked', createdAt: new Date(Date.now() - 48 * 60 * 60_000) } })
    const pending = await prisma.$transaction(tx => takeExecutorCodingSessionClosesInTransaction(tx, {
      executorId: world.executorId, now: new Date() }))
    assert.equal(pending.length, 1, 'an offline machine still receives withdrawal after two days')
    const payload = { args: { server: 'coding-sessions', tool: 'session_list' },
      owner: { actorUserId: world.holderId, agentId: world.agentId } }
    await assert.rejects(assertExecutorMcpCallPayload(prisma, binding.bindingId, payload), /must confirm/)
    await assertExecutorMcpCallPayload(prisma, binding.bindingId, { args: { server: 'kelpie' } })
    await prisma.executorCodingSessionCloseRequest.update({ where: { id: close.id }, data: { resolvedAt: new Date() } })
    await check()
    const origin = { userId: world.holderId, organizationId: world.organizationId, teamId, uoaIdentity: oldProof }
    const grant = await preparePrivateTicketOwnerGrant(admission, { origin, ownerUserId: world.holderId })
    assert.ok(grant.grant)
    const machine = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: world.agentId },
      tenant: { organizationId: world.organizationId, teamId }, actionContext: { requestId: 'native-ticket',
        purpose: 'ticket.work', ticketWorkId: randomUUID(), authorizerOrigin: origin } })
    const carried = carryPrivateTicketOwnerGrant(machine, grant.grant)!
    assert.ok(await preparePrivateTicketComputerOwner(carried, world.holderId, origin))
    assert.equal(await preparePrivateTicketComputerOwner(carried, world.holderId, null), null)
    assert.equal(await preparePrivateTicketComputerOwner(carried, world.holderId,
      { ...origin, uoaIdentity: replacementProof }), null)
    assert.equal(await preparePrivateTicketComputerOwner(carried, world.adminId), null)
    assert.equal(await preparePrivateTicketComputerOwner(JSON.parse(JSON.stringify(carried)), world.holderId), null)
    const task = await prisma.task.create({ data: { organizationId: world.organizationId,
      projectId: world.projectId, title: 'Oprav přihlášení', status: 'in_progress' } })
    const trigger = await prisma.agentTrigger.create({ data: { agentId: world.agentId, type: 'ticket_changed',
      enabled: true, status: 'active', config: {} } })
    const work = await prisma.agentTicketWork.create({ data: { organizationId: world.organizationId,
      projectId: world.projectId, taskId: task.id, agentId: world.agentId, triggerId: trigger.id,
      threadId: world.threadId, status: 'active', ownerOrigin: origin } })
    const kickoff = await postMessage(world, { role: 'system', userId: null, metadata: { ticketWorkKickoff: {
      workId: work.id, events: [{ at: new Date().toISOString(), reason: 'pickup', text: 'Work started' }],
    } } })
    const ticketRun = await createRun(world, { triggerMessageId: kickoff.id })
    const ticketActor = carryPrivateTicketOwnerGrant({ ...machine,
      actionContext: { ...machine.actionContext, ticketWorkId: work.id } }, grant.grant)!
    const job = { ...jobFor(world, { messageId: kickoff.id, runId: ticketRun.id, interactive: false }),
      actorContext: ticketActor }
    await bindTicketExecutors(prisma, { job, runId: ticketRun.id, workId: work.id })
    const ticketBindings = await prisma.executorBinding.findMany({ where: { runId: ticketRun.id } })
    assert.equal(ticketBindings.length, 2, 'the real binder uses independently proved original computer ownership')
    assert.equal(ticketActor.actionContext.effectiveUserId, undefined, 'the machine never becomes a human actor')
    const ticketCall = ticketBindings.find(row => row.operationKey === 'mcp.call')!
    const ticketOwner = { actorUserId: world.holderId, agentId: world.agentId,
      contextId: `ticket:${work.id}:${task.id}` }
    assert.equal(ticketCall.codingSessionOwnerKey, executorCodingSessionOwnerKey(world.executorId, ticketOwner))
    await prisma.agentTicketWork.update({ where: { id: work.id }, data: { executorId: world.executorId } })
    const capturedTicket = await prisma.executorBinding.findUniqueOrThrow({ where: { id: ticketCall.id } })
    assert.equal(capturedTicket.codingSessionOwnerKey,
      executorCodingSessionOwnerKey(world.executorId, ticketOwner), 'later work changes cannot replace the namespace')
    await prisma.agentTicketWork.delete({ where: { id: work.id } })
    await prisma.agentTrigger.delete({ where: { id: trigger.id } })
    await prisma.task.delete({ where: { id: task.id } })
    const legacyRun = await createRun(world, { triggerMessageId: message.id })
    const currentBinding = await prisma.executorBinding.findUniqueOrThrow({ where: { id: binding.bindingId } })
    const legacy = await prisma.executorBinding.create({ data: { executorId: world.executorId, runId: legacyRun.id,
      capabilityRevisionId: currentBinding.capabilityRevisionId, operationKey: 'mcp.call', authorizationRevision: 1,
      fence: 1n, candidateHandleDigest: currentBinding.candidateHandleDigest,
      humanAuthority: captureHumanAuthorityReference(original) } })
    await assert.rejects(assertExecutorMcpCallPayload(prisma, legacy.id, payload), /namespace is unavailable/)
    await assert.rejects(prisma.executorBinding.update({ where: { id: legacy.id },
      data: { codingSessionOwnerKey: key } }), /namespace is immutable/)
    const captured = captureHumanAuthorityReference(machine)
    assert.deepEqual((captured.actionContext as Record<string, unknown>).authorizerOrigin, origin)
    // The existing chat path must forward its original carried caller, without a local membership fallback.
    await prisma.channel.update({ where: { id: world.channelId }, data: { type: 'dm' } })
    await prisma.channelMember.deleteMany({ where: { channelId: world.channelId } })
    await prisma.channelMember.create({ data: { channelId: world.channelId, userId: world.holderId } })
    const chatMessage = await postMessage(world, {})
    const chatRun = await createRun(world, { triggerMessageId: chatMessage.id })
    assert.equal(await bindChatExecutors(prisma, { runId: chatRun.id,
      job: { ...jobFor(world, { messageId: chatMessage.id, runId: chatRun.id, interactive: true }),
        actorContext: replacement } }), true)
    await prisma.uoaAssuranceCredential.update({ where: { id: oldProof.assuranceCredentialId },
      data: { revokedAt: new Date() } })
    await assert.rejects(check(), /no longer authorized/)
    await prisma.run.deleteMany({ where: { id: { in: [run.id, ticketRun.id, legacyRun.id, chatRun.id] } } })
    assert.equal(await prisma.executorBinding.count({ where: { runId: ticketRun.id } }), 0)
    assert.ok(await prisma.executorCodingSessionSource.findFirst({ where: {
      executorId: world.executorId, ownerKey: capturedTicket.codingSessionOwnerKey! } }))
    await prisma.$transaction(tx => revokeCapturedUoaCredentials(tx, [oldProof.assuranceCredentialId], new Date()))
    const withdrawn = await prisma.executorCodingSessionCloseRequest.findMany({
      where: { executorId: world.executorId, resolvedAt: null } })
    assert.equal(withdrawn.some(row => row.ownerKey === key), false, 'healthy chat successor retains its namespace')
    assert.ok(withdrawn.some(row => row.ownerKey === capturedTicket.codingSessionOwnerKey),
      'withdrawal still reaches the original ticket namespace after mutable work provenance is deleted')
    const observedAt = new Date(Date.now() + 120_000)
    const acknowledged = await prisma.$transaction(tx => takeExecutorCodingSessionClosesInTransaction(tx, {
      executorId: world.executorId, now: observedAt, localMcp: [{ available: true, server: 'coding-sessions',
        observedAt: observedAt.toISOString(), codingSessions: [] }] }))
    assert.deepEqual(acknowledged, [], 'a later complete machine report acknowledges retained withdrawal')
    const expiry = new Date(Date.now() + 700_000)
    const expired = await prisma.$transaction(tx => takeExecutorCodingSessionClosesInTransaction(tx, {
      executorId: world.executorId, now: expiry }))
    assert.equal(expired.length, 1, 'heartbeat closes naturally expired source after run retention')
    assert.equal(expired[0]!.ownerKey, key)
    const terminal = await prisma.executorCodingSessionSource.findFirstOrThrow({ where: {
      executorId: world.executorId, ownerKey: key } })
    assert.ok(terminal.withdrawnAt)
    await assert.rejects(prisma.executorCodingSessionSource.update({ where: { id: terminal.id },
      data: { withdrawnAt: null } }), /terminal withdrawal/)
    const finalReport = new Date(expiry.getTime() + 120_000)
    await prisma.$transaction(tx => takeExecutorCodingSessionClosesInTransaction(tx, {
      executorId: world.executorId, now: finalReport, localMcp: [{ available: true, server: 'coding-sessions',
        observedAt: finalReport.toISOString(), codingSessions: [] }] }))
    assert.deepEqual(await prisma.$transaction(tx => takeExecutorCodingSessionClosesInTransaction(tx, {
      executorId: world.executorId, now: finalReport })), [], 'acknowledged terminal source never reissues its close')
    // A new explicit selection is a new grant; it cannot reactivate the immutable old source row.
    const freshProof = await identity()
    const fresh = (await prepareActorHumanAuthority(admission,
      world.contextFor(world.holderId, { uoaIdentity: freshProof }))).actorContext!
    const freshMessage = await postMessage(world, {})
    const freshRun = await createRun(world, { triggerMessageId: freshMessage.id })
    assert.equal(await bindChatExecutors(prisma, { runId: freshRun.id,
      job: { ...jobFor(world, { messageId: freshMessage.id, runId: freshRun.id, interactive: true }),
        actorContext: fresh } }), true)
    const freshBinding = await prisma.executorBinding.findFirstOrThrow({ where: {
      runId: freshRun.id, operationKey: 'mcp.call' } })
    await assertExecutorMcpCallPayload(prisma, freshBinding.id, payload)
    await prisma.$transaction(tx => revokeCapturedUoaCredentials(tx, [oldProof.assuranceCredentialId], new Date()))
    assert.equal(await prisma.executorCodingSessionCloseRequest.count({ where: {
      executorId: world.executorId, ownerKey: key, resolvedAt: null } }), 0)
    assert.equal(await preparePrivateTicketComputerOwner(carried, world.holderId), null)
    assert.equal((await prisma.uoaAssuranceCredential.findUniqueOrThrow({ where: {
      id: replacementProof.assuranceCredentialId } })).revokedAt, null)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: world.organizationId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
  } finally {
    await world.cleanup()
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.$disconnect()
  }
})
