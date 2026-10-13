import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { type ExecutorChatgptContext, type LocalInferenceSignedEnvelope } from '@nessie/schemas'
import { verifyLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { ChatgptReceiptCustody } from '../src/chatgpt-receipt-custody.js'
import { newChatgptProfileKey } from '../src/chatgpt-profile-key.js'
import { chatgptCompanionFingerprint } from '../src/chatgpt-profile-authority.js'
import { chatgptBytesDigest } from '../src/chatgpt-profile-store.js'
import { ensureOwnerOnlyStateDirectory, secureOwnerOnlyStateFile } from '../src/state-security.js'
import { verifyInferenceTestState } from './fixtures/local-inference-security.js'
import { localResult } from './fixtures/local-inference-host.js'
import type { PersonalReceiptTransport } from '../src/personal-receipt-transport.js'
import type { PersonalStateMutation } from '../src/personal-state-mutation.js'

const security = { platform: 'win32' as const, helper: verifyInferenceTestState }
const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-chatgpt-custody-'))
  await ensureOwnerOnlyStateDirectory(root, security)
  const key = newChatgptProfileKey(randomUUID())
  const principal = { serverOrigin: 'https://nessie.example', identityIssuer: 'https://nessie.example',
    organizationId: randomUUID(), teamId: randomUUID(), ownerUserId: randomUUID(), ownerSubject: 'local:fixture' }
  const context: ExecutorChatgptContext = { protocolVersion: 1, nonce: 'n'.repeat(48),
    executorId: randomUUID(), hostId: randomUUID(), profileId: key.profileId, delegationId: randomUUID(),
    role: 'chatgpt', publicKeyFingerprint: chatgptCompanionFingerprint(key), connectionEpoch: '2',
    hostConnectionEpoch: '3', principal, deployment: 'selfHosted', observedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString() }
  const source = { kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
    billingSource: 'personal_plan' as const, profileId: key.profileId, accountGeneration: 1, consentRevision: 1 }
  const mutation: PersonalStateMutation = { root, durability: 'process_crash' as const,
    ensureDirectory: async (path: string) => {
      if (path !== root) await mutation.ensureDirectory(dirname(path))
      await ensureOwnerOnlyStateDirectory(path, security)
    },
    barrier: async () => undefined, // CAS fixture only, no native durability claim.
    mutate: async (path: string, operation: {
      operation: 'replace'; bytes: Uint8Array; expectedDigest: string | null
    } | { operation: 'delete'; expectedDigest: string }) => {
      const prior = await readFile(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      assert.equal(prior ? chatgptBytesDigest(prior) : null, operation.expectedDigest)
      if (operation.operation === 'delete') await unlink(path)
      else { await writeFile(path, operation.bytes); await secureOwnerOnlyStateFile(path, security) }
    } }
  let allowForget = false
  let failDelivery = false
  const envelopes: LocalInferenceSignedEnvelope[] = []
  const delivered = async (envelope: LocalInferenceSignedEnvelope, body: unknown) => {
    assert.equal(verifyLocalInferenceEnvelope({ envelope, body, machinePublicKey: key.publicKey }).ok, true)
    if (failDelivery) throw new Error('fixture remote offline')
    envelopes.push(envelope)
    return { acknowledged: true as const }
  }
  const create = (current = context) => new ChatgptReceiptCustody({ mutation, context: current, key,
    accountGeneration: 1, consentRevision: 1, security, canForget: async () => allowForget,
    api: { resultReceipt: input => delivered(input.envelope, input.receipt),
      terminationReceipt: input => delivered(input.envelope, input.termination) } })
  const custody = create()
  await custody.open()
  const incoming = (): Parameters<PersonalReceiptTransport['retainAttempt']>[0] => {
    const runId = randomUUID()
    return { dispatchFence: 2,
      host: { hostId: context.hostId, organizationId: principal.organizationId,
        connectionEpoch: '3', executorConnectionEpoch: '2' },
      admission: { admissionId: randomUUID(), resourceId: randomUUID(), fence: randomUUID(), inferenceSource: source },
      attempt: { attemptId: randomUUID(), hostId: context.hostId, hostEpoch: 3, runId,
        runFence: 'run-fence', invocationId: 'invocation', bindingId: randomUUID(), bindingRevision: 1,
        modelName: `chatgpt/${key.profileId}/gpt-6.1-sol`, modelDigest: 'a'.repeat(64), inferenceSource: source,
        personalAuthority: { principal,
          agent: { kind: 'private', id: randomUUID(), ownerUserId: principal.ownerUserId, teamId: principal.teamId },
          origin: { kind: 'interactive', requestingUserId: principal.ownerUserId, rootRunId: runId },
          rootRunId: runId, runId, soleReaderUserId: principal.ownerUserId } } }
  }
  const receipt = (origin: ReturnType<typeof incoming>) => ({ attemptId: origin.attempt.attemptId,
    dispatchFence: origin.dispatchFence, result: { ...localResult(), inferenceSource: source,
      capability: { ...localResult().capability, model: origin.attempt.modelName, provider: 'executor/chatgpt' },
      modelDigest: origin.attempt.modelDigest, usage: { inputTokens: null, outputTokens: null } } })
  return { root, custody, create, context, source, incoming, receipt, envelopes,
    forget: () => { allowForget = true }, offline: () => { failDelivery = true },
    clean: () => rm(root, { recursive: true, force: true }) }
}

test('original host epochs survive restart and receipts are freshly signed for the exact original body', async () => {
  const f = await fixture()
  try {
    const origin = f.incoming()
    await f.custody.transport.retainAttempt(origin)
    const restarted = f.create({ ...f.context, connectionEpoch: '8', hostConnectionEpoch: '9' })
    await restarted.transport.result(f.receipt(origin))
    await restarted.transport.termination({ ...origin.admission,
      attemptId: origin.attempt.attemptId, confirmed: false })
    assert.deepEqual(f.envelopes.map(value => [value.purpose, value.connectionEpoch, value.executorConnectionEpoch]),
      [['result', '3', '2'], ['termination', '3', '2']])
    assert.equal(f.envelopes[1]!.sequence, f.envelopes[0]!.sequence + 1)
    assert.equal(await restarted.settled(), false, 'ACK does not replace native outbox absence')
    f.forget()
    assert.equal(await restarted.settled(), true)
    const metadata = await readFile(join(f.custody.directory, 'origins.json'), 'utf8')
    assert.equal(metadata.includes('"resultKnownAck":false'), true, 'unknown usage is never invented')
    assert.equal(metadata.includes('receiptKey'), false)
    assert.equal(metadata.includes('privateKey'), false)
    assert.equal(metadata.includes('messages'), false)
  } finally { await f.clean() }
})

test('four unresolved origins reserve outcome capacity, and the fifth is refused without eviction', async () => {
  const f = await fixture()
  try {
    const originals = Array.from({ length: 4 }, f.incoming)
    for (const origin of originals) await f.custody.transport.retainAttempt(origin)
    await f.custody.transport.retainAttempt(originals[0]!)
    await assert.rejects(f.custody.transport.retainAttempt(f.incoming()), /receipt_custody_unavailable/u)
    assert.equal(JSON.parse(await readFile(join(f.custody.directory, 'origins.json'), 'utf8')).records.length, 4)
    assert.equal(f.envelopes.length, 0)
  } finally { await f.clean() }
})

test('source/admission substitution and an unacknowledged delivery cannot mark local clearance', async () => {
  const f = await fixture()
  try {
    const origin = f.incoming()
    await assert.rejects(f.custody.transport.retainAttempt({ ...origin,
      admission: { ...origin.admission, inferenceSource: { ...f.source, consentRevision: 2 } } }))
    await f.custody.transport.retainAttempt(origin)
    await assert.rejects(f.custody.transport.termination({ ...origin.admission, fence: randomUUID(),
      attemptId: origin.attempt.attemptId, confirmed: true }))
    f.offline()
    await assert.rejects(f.custody.transport.result(f.receipt(origin)), /remote offline/u)
    f.forget()
    assert.equal(await f.custody.settled(), false)
    assert.equal(f.envelopes.length, 0)
  } finally { await f.clean() }
})
