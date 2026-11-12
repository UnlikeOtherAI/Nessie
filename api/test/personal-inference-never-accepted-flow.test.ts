import assert from 'node:assert/strict'
import { hashJsonValue } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import { mkdtemp, open, readdir, rename, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { sealLocalInferenceAttempt } from '@nessie/runtime'
import { LocalInferenceAttemptRequestSchema, PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { initialGoalBudget, reserveRootInferenceInTransaction, rootInferenceInvocationId } from '@nessie/team-admin'
import { barrierClient, createRun, seedLiveness } from '../../packages/db/test/run-liveness-fixture.js'
import { reconcilePersonalInferenceAttemptInterruption } from
  '../../worker/src/run/execute/personal-inference-attempt.js'
import { createChatgptBackend } from '../../executor/src/chatgpt-backend.js'
import { CHATGPT_MODELS_URL } from '../../executor/src/chatgpt-http.js'
import { LocalInferenceCoordinator } from '../../executor/src/local-inference-coordinator.js'
import { cloudCapacityFileDigest, syncCloudCapacityDirectory } from '../../executor/src/cloud-capacity-state.js'
import { LocalInferenceHostLoop } from '../../executor/src/local-inference-host.js'
import { LocalInferenceApiError, type LocalInferenceHostTransport } from '../../executor/src/local-inference-api.js'
import { machineKeys, receiptJournal } from '../../executor/test/fixtures/local-inference-host.js'
import { verifyInferenceTestState } from '../../executor/test/fixtures/local-inference-security.js'
import { registerLocalInferenceReceiptRoutes } from '../src/routes/local-inference-receipt-routes.js'
import { personalCompanionKeyFingerprint } from '../src/services/executor-personal-key.js'
import { attachLocalInferenceResource } from '../src/services/local-inference-resource.js'
import { pollLocalInferenceAttempt } from '../src/services/local-inference-attempt-poll.js'
import { controlLocalInferenceAttempt } from '../src/services/local-inference-attempt-control.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const ring = { activeVersion: 'fixture', keys: { fixture: 'test-only-receipt-key' } }
for (const mode of ['failed', 'fenced'] as const) dbTest(`${mode} ACK disposes original intent and next root works`,
  async t => {
    const prisma = barrierClient(), seed = await seedLiveness(prisma), keys = machineKeys()
    const directory = await mkdtemp(join(tmpdir(), 'nessie-closed-receipt-flow-'))
    const security = process.platform === 'win32' ? { helper: verifyInferenceTestState } : {}
    const source = { kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
      billingSource: 'personal_plan' as const, profileId: randomUUID(), accountGeneration: 1, consentRevision: 1 }
    let barriers = 0
    const coordinator = await LocalInferenceCoordinator.openChatgpt(source, { directory, security,
      cloudMutation: async (path, mutation) => {
        assert.equal(await cloudCapacityFileDigest(path), mutation.expectedDigest)
        if (mutation.operation === 'delete') { await unlink(path); return }
        const draft = `${path}.${randomUUID()}.fixture-new`
        const file = await open(draft, 'wx', 0o600)
        try { await file.writeFile(mutation.bytes); await file.sync() } finally { await file.close() }
        await rename(draft, path)
      }, cloudBarrier: async path => {
        // Actual namespace read, not a truthy durability substitute. POSIX additionally fsyncs.
        await readdir(path); barriers++
        if (process.platform !== 'win32') await syncCloudCapacityDirectory(path)
      },
    })
    const user = await prisma.user.create({ data: { email: `${randomUUID()}@closed-receipt-fixture.test`,
      displayName: 'Local receipt fixture' } })
    await prisma.organizationMember.create({ data: { organizationId: seed.organizationId, userId: user.id } })
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: seed.threadId }, include: { channel: true } })
    await prisma.agent.update({ where: { id: seed.agentId }, data: { ownerUserId: user.id, visibility: 'private' } })
    const principal = { organizationId: seed.organizationId, teamId: thread.channel.teamId!, ownerUserId: user.id,
      ownerSubject: `local:${user.id}`, serverOrigin: 'https://fixture.example',
      identityIssuer: 'https://identity.example' }
    const parentKeys = machineKeys()
    const executor = await prisma.executor.create({ data: { organizationId: seed.organizationId,
      scopeKind: 'organization', pairingOwnerUserId: user.id, pairingTeamId: principal.teamId,
      label: 'Receipt parent', status: 'online', activeConnectionEpoch: 1n, lastSeenAt: new Date(),
      machinePublicKey: parentKeys.publicKey, machineKeyFingerprint: personalCompanionKeyFingerprint(parentKeys.publicKey),
    } })
    const delegation = await prisma.executorPersonalInferenceDelegation.create({ data: { ...principal,
      executorId: executor.id, profileId: source.profileId, publicKey: keys.publicKey,
      publicKeyFingerprint: personalCompanionKeyFingerprint(keys.publicKey), parentConnectionEpoch: 1n,
      expiresAt: new Date(Date.now() + 600_000) } })
    const host = await prisma.localInferenceHost.create({ data: { organizationId: seed.organizationId,
      custodianUserId: user.id, role: 'chatgpt', transport: 'executor', displayLabel: 'Receipt flow',
      executorId: delegation.executorId, personalProfileId: source.profileId, personalTeamId: principal.teamId,
      personalDelegationId: delegation.id, publicKey: keys.publicKey,
      publicKeyFingerprint: delegation.publicKeyFingerprint } })
    const app = Fastify()
    registerLocalInferenceReceiptRoutes(app, { prisma, config: loadConfig({ argv: [], env: {} }),
      encryptionKeyRing: ring } as unknown as RouteDeps)
    await app.ready()
    t.after(async () => {
      await app.close()
      await prisma.tokenLedgerEvent.deleteMany({ where: { organizationId: seed.organizationId } })
      await prisma.localInferenceAttempt.deleteMany({ where: { hostId: host.id } })
      await prisma.inferenceResourceAdmission.deleteMany({
        where: { resource: { organizationId: seed.organizationId } },
      })
      await prisma.localInferenceHost.delete({ where: { id: host.id } })
      await prisma.executorPersonalInferenceDelegation.delete({ where: { id: delegation.id } })
      await prisma.executor.delete({ where: { id: executor.id } })
      await prisma.localInferenceResource.deleteMany({ where: { organizationId: seed.organizationId } })
      await seed.cleanup(); await prisma.user.delete({ where: { id: user.id } }); await prisma.$disconnect()
      await rm(directory, { recursive: true, force: true })
    })
    let posts = 0, preparations = 0, sequence = 0, firstAttemptId = ''
    const backend = createChatgptBackend({ listReadyProfiles: async () => [source], acquireAccess: async input => ({
      accessToken: 'test-only-provider-token', signal: input.signal, release: async () => undefined,
    }) }, { fetchImpl: async url => {
      if (url === CHATGPT_MODELS_URL) return Response.json({ models: [{ slug: 'gpt-6.1-sol', visibility: 'list' }] })
      posts++
      return new Response(`data: ${JSON.stringify({ type: 'response.completed', response: {
        id: 'completed', model: 'gpt-6.1-sol', status: 'completed', output: [{ id: 'answer', type: 'message',
          role: 'assistant', content: [{ type: 'output_text', text: 'Done' }] }],
          usage: { input_tokens: 2, output_tokens: 1 },
      } })}\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    } })
    const model = (await backend.observe())[0]!
    const createAttempt = async () => {
      const runFence = randomUUID(), invocationId = randomUUID()
      const runId = await createRun(prisma, seed, { status: 'running', executorToken: runFence })
      const authority = { principal, runId, rootRunId: runId, soleReaderUserId: user.id,
        agent: { kind: 'private', id: seed.agentId, ownerUserId: user.id, teamId: principal.teamId },
        origin: { kind: 'interactive', requestingUserId: user.id, rootRunId: runId } }
      const pin = PersonalInferenceRunSnapshotSchema.parse({ version: 1, personalAuthority: authority,
        inferenceSource: source, provider: 'executor/chatgpt', modelName: model.name,
        providerModelId: model.providerModelId,
        modelDigest: model.manifestDigest, bindingId: randomUUID(), bindingRevision: 1, hostId: host.id, hostEpoch: 1,
        contextWindowTokens: 1_050_000, naturalMaxOutputTokens: 128_000 })
      await prisma.run.update({ where: { id: runId }, data: { personalInferenceSnapshot: pin,
        goalBudgetState: initialGoalBudget() } })
      const reservationId = rootInferenceInvocationId(runId, invocationId)
      await prisma.$transaction(tx => reserveRootInferenceInTransaction(tx, {
        rootRunId: runId, invocationId: reservationId, inputTokens: 20,
      }))
      const request = LocalInferenceAttemptRequestSchema.parse({ ...pin, bindingRevision: 1,
        attemptId: randomUUID(), runId, personalAuthority: authority, hostEpoch: 1, invocationId,
        modelDigest: model.manifestDigest, modelName: model.name, numCtx: pin.contextWindowTokens,
        deadlineAt: new Date(Date.now() + 600_000).toISOString(), runFence, protocolVersion: 1,
        messages: [{ role: 'user', content: 'Soukromě pokračuj pls.' }], tools: [] })
      const attempt = await prisma.localInferenceAttempt.create({ data: { id: request.attemptId,
        runId, invocationId, hostId: host.id, organizationId: seed.organizationId, bindingId: pin.bindingId,
        hostEpoch: 1, runFence: request.runFence, deadlineAt: new Date(request.deadlineAt),
        requestDigest: 'b'.repeat(64), modelDigest: model.manifestDigest, inferenceSource: source,
        personalAuthority: authority, personalInputAuthority: { version: 1, recipient: 'openai_cloud',
          requestDigest: 'b'.repeat(64), contextReceipts: [],
          components: request.messages.map(message => ({ adapter: 'conversation',
            digest: hashJsonValue(message), sourceReceipts: [] })), consumedReceipt: { source: {
              id: 'fixture-receipt', version: '1', hash: hashJsonValue({ basis: [], privateSources: [],
                versions: [], sharedScopes: [] }) }, basis: [], privateSources: [], versions: [], sharedScopes: [] } },
        personalDelegationSnapshot: { delegationId: delegation.id,
          executorId: delegation.executorId, parentConnectionEpoch: '1',
          publicKeyFingerprint: delegation.publicKeyFingerprint },
        rootReservationRunId: runId, rootReservationInvocationId: reservationId,
        encryptedRequest: Uint8Array.from(sealLocalInferenceAttempt(ring, request)),
      } })
      return attempt
    }
    const deliver = async (purpose: 'result' | 'termination', body: unknown) => {
      if (purpose === 'termination') {
        assert.equal((await readdir(directory)).some(name => /^slot-\d+\.json$/.test(name)), false)
      }
      const envelope = signLocalInferenceEnvelope({ body, machinePrivateKey: keys.privateKey,
        header: { hostId: host.id, organizationId: seed.organizationId, connectionEpoch: '1',
          executorConnectionEpoch: '1', purpose, protocolVersion: 1,
          sentAt: new Date().toISOString(), sequence: ++sequence } })
      const response = await app.inject({ method: 'POST', url: `/api/local-inference/daemon/receipts/${purpose}`,
        payload: purpose === 'result' ? { envelope, receipt: body } : { envelope, termination: body } })
      if (response.statusCode !== 200) throw new LocalInferenceApiError('LOCAL_HOST_UNAVAILABLE', response.statusCode)
      return { acknowledged: true as const }
    }
    const transport: LocalInferenceHostTransport = {
      attachResource: async resource => {
        const control = await prisma.$transaction(tx => attachLocalInferenceResource(tx, { ...resource, host }))
        assert.ok(control); return control
      },
      claim: async poll => {
        const claimed = await prisma.$transaction(tx => pollLocalInferenceAttempt(tx, {
          ...poll, hostId: host.id, hostEpoch: host.connectionEpoch, encryptionKeyRing: ring,
          authorizePersonalAttempt: async () => true,
        }))
        return { admission: claimed?.admission ?? null,
          attempt: claimed?.request ? LocalInferenceAttemptRequestSchema.parse(claimed.request) : null,
          dispatchFence: claimed?.dispatchFence ?? null }
      }, accept: async control => {
        if (control.attemptId === firstAttemptId) {
          if (mode === 'failed') throw new LocalInferenceApiError('LOCAL_HOST_UNAVAILABLE', 404)
          await prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, control.attemptId))
        }
        return { state: await prisma.$transaction(tx => controlLocalInferenceAttempt({ ...control,
          hostId: host.id, hostEpoch: host.connectionEpoch, tx,
          authorizePersonalAttempt: async () => true, stillAuthorized: async () => true })) }
      }, heartbeat: async () => ({ serverTime: new Date().toISOString() }), frame: () => undefined,
      result: receipt => deliver('result', receipt), terminate: termination => deliver('termination', termination),
    }
    const journal = receiptJournal().journal
    const loop = new LocalInferenceHostLoop({ backend, coordinator, journal, transport, origin: 'unused',
      personalReceipts: { retainAttempt: async () => undefined,
        // This intake fixture proves the DB acceptance gate. The original
        // native stage CAS and restart outcomes have separate custody fixtures.
        prepareInvocation: async input => {
          const accepted = await prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: input.attemptId } })
          assert.ok(accepted.acceptedAt)
          assert.equal(accepted.dispatchFence, input.dispatchFence)
          preparations++
        },
        result: transport.result, termination: transport.terminate },
      isPaused: () => false, onFailure: () => undefined, identity: { hostId: host.id,
        organizationId: seed.organizationId,
        connectionEpoch: '1', executorConnectionEpoch: '1', machinePrivateKey: keys.privateKey } })
    await loop.syncResource()
    const first = await createAttempt(); firstAttemptId = first.id
    await loop.pollOnce()
    assert.equal(posts, 0)
    assert.equal(preparations, 0, 'a refused acceptance cannot prepare provider entry')
    await prisma.$transaction(tx => reconcilePersonalInferenceAttemptInterruption(tx, first.id))
    const next = await createAttempt()
    await loop.pollOnce()
    assert.equal(posts, 1, 'only the unrelated admitted root reached the provider')
    assert.equal(preparations, 1)
    assert.deepEqual(await journal.pending(), [])
    assert.equal((await readdir(directory)).some(name => name.startsWith('termination-')), false)
    const closed = await prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: first.id } })
    assert.equal(closed.acceptedAt, null); assert.equal(closed.state, 'cancelled')
    assert.equal(closed.personalProviderTerminatedAt, null)
    assert.ok(closed.resultDigest)
    assert.equal(await prisma.tokenLedgerEvent.count({ where: { runId: first.runId } }), 0)
    const billed = await prisma.tokenLedgerEvent.findFirstOrThrow({ where: { runId: next.runId } })
    assert.equal(billed.billingSource, 'personal_plan')
    assert.equal((billed.metadata as Record<string, unknown>).nessieInferenceFee, 0)
    assert.equal((await prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: next.id } })).state, 'completed')
    const budget = (await prisma.run.findUniqueOrThrow({ where: { id: first.runId } }))
      .goalBudgetState as ReturnType<typeof initialGoalBudget>
    assert.equal(budget.reservations[0]?.state, 'unused')
    assert.ok(barriers > 0)
  })
