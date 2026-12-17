import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import type { DevTicketIsolation, Prisma } from '@prisma/client'
import { requireIsolationDrain } from '@nessie/executor-manage'
import { recordLaunchOffer, requireUnisolatedLaunch }
  from '../../../packages/executor-manage/src/t3-session/authorization/ticket-isolation.js'

const digest = () => randomBytes(32).toString('hex')

export async function checkLaunchEvidence(tx: Prisma.TransactionClient, row: Omit<DevTicketIsolation, 'secretRef'>,
  userId: string, queued: boolean) {
  const drain = () => requireIsolationDrain(tx, row)
  const another = await tx.organization.create({ data: { name: randomUUID() } })
  const project = await tx.project.create({ data: { organizationId: another.id, name: randomUUID() } })
  const team = await tx.team.create({ data: { name: randomUUID(), projectId: project.id } })
  const launch = async (organizationId: string, teamId: string, target: string, expired = false) => {
    const executor = await tx.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: userId, status: 'online', scopeKind: 'private', label: 'registered' } })
    const route = { executorId: executor.id, environmentId: randomUUID() }
    await tx.executorT3Environment.create({ data: route })
    const commandId = randomUUID(), correlationId = randomUUID(), threadId = randomUUID(), sessionId = randomUUID()
    const key = { ...route, commandId }, attempt = { ...route, correlationId }
    const where = { executorId_environmentId_commandId: key }
    const createdAt = new Date(Date.now() - 5000), expiresAt = new Date(Date.now() + 30000)
    const fingerprint = 'hmac-sha256:' + digest(), requestSha256 = 'sha256:' + digest()
    await tx.executorT3CommandReceipt.create({ data: { ...key, actorReference: {}, fingerprint,
      fingerprintKeyVersion: 'v1', createdAt } })
    await tx.executorT3Delivery.create({ data: { ...attempt, commandId, createdAt, expiresAt,
      connectionEpoch: 1n, runtimeGeneration: 'fixture', relayOrdinal: 1n,
      state: expired ? 'expired' : queued ? 'prepared' : 'offered' } })
    const issuerId = digest(), inspectionId = digest()
    await tx.executorT3ExecutionIssuer.create({ data: { id: issuerId, executorId: executor.id, organizationId,
      teamId, userId, humanAuthority: {}, requestId: randomUUID(), keyId: digest(), publicKey: 'fixture',
      descriptor: {}, challenge: {}, challengeDigest: requestSha256, executorRevision: 1, connectionEpoch: 1n,
      createdAt, expiresAt } })
    await tx.executorT3ExecutionInspection.create({ data: { ...attempt, id: inspectionId, issuerId,
      requestSha256, relayHmac: fingerprint, fingerprintKeyVersion: 'v1', requestCiphertext: 'fixture',
      authorityReference: {}, challenge: { commandId }, createdAt, expiresAt } })
    const targets = [{ kind: 'project' as const, id: target, scope: 'existing' as const }]
    await tx.executorT3ExecutionGraph.create({ data: { ...attempt, issuerId, inspectionId, id: digest(),
      requestSha256, sourceRootKey: 'fixture', sourceGeneration: 'fixture', receipt: {},
      payload: { binding: { threadId, commandId }, targets }, createdAt, expiresAt } })
    if (expired) return
    const resume = () => requireUnisolatedLaunch(tx, key, targets)
    if (queued) {
      await drain()
      const scope = await resume()
      assert.equal(scope.threadId, null)
      await recordLaunchOffer(tx, key, threadId, scope)
      const first = await tx.executorT3CommandReceipt.findUniqueOrThrow({ where })
      assert.equal(first.launchThreadId, threadId)
      assert.deepEqual(first.launchScope, scope)
      assert.ok(first.launchOfferedAt)
      await recordLaunchOffer(tx, key, threadId, await resume())
      const retry = await tx.executorT3CommandReceipt.findUniqueOrThrow({ where })
      assert.deepEqual(retry.launchOfferedAt, first.launchOfferedAt)
      await assert.rejects(recordLaunchOffer(tx, key, randomUUID(), scope), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    } else {
      await assert.rejects(resume(), { code: 'T3_ENVIRONMENT_SCOPE_DENIED' })
    }
    await tx.executorT3CommandReceipt.update({ where, data: { state: 'admitted', sourceSequence: 1n } })
    await tx.executorHostSession.create({ data: { executorId: executor.id, sessionId, ownerKey: 'fixture',
      title: 'launch', agent: 'codex', root: 'repo', status: 'working',
      reportedAt: new Date(), requestedUntil: expiresAt } })
    await tx.executorT3SessionSource.create({ data: { ...route, threadId, sessionId, sourceKind: 'managed',
      sourceStorageKey: 'fixture', sourceSchemaVersion: 1 } })
    return (closedAt: Date) => tx.executorHostSession.updateMany({ where: { executorId: executor.id, sessionId },
      data: { status: 'closed', closedAt } })
  }
  if (!queued) {
    await launch(row.organizationId, row.teamId, row.projectId, true)
    await drain()
    await launch(another.id, team.id, project.id)
    await drain()
  }
  const close = await launch(row.organizationId, row.teamId, row.projectId)
  assert.ok(close)
  await assert.rejects(drain(), /Ticket coding access/)
  for (const zone of ['America/New_York', 'Europe/Prague']) {
    await tx.$queryRaw`SELECT set_config('TimeZone', ${zone}, true)`
    await close(new Date(Date.now() - 60000))
    await assert.rejects(drain(), /Ticket coding access/)
    await close(new Date(Date.now() + 60000))
    await drain()
  }
}
