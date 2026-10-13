import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { signLocalInferenceResourceAttachment } from '@nessie/local-inference-host'
import type { ExecutorInferenceSource } from '@nessie/schemas'
import { attachLocalInferenceResource } from '../src/services/local-inference-resource.js'

const fixture = () => {
  const host = { id: randomUUID(), organizationId: randomUUID(), custodianUserId: randomUUID(),
    connectionEpoch: 1, role: 'chatgpt', transport: 'executor', personalProfileId: randomUUID(),
    inferenceResourceId: null as string | null, pausedAt: null }
  const resources = new Map<string, {
    id: string; publicKeyFingerprint: string; inferenceSource?: ExecutorInferenceSource;
    custodianUserId: string; organizationId: string; capacity: number; controlRevision: number;
    pausedAt: Date | null; healthReason: string | null }>()
  const tx = {
    $executeRaw: async () => 0, $queryRaw: async () => [],
    localInferenceHost: { findUnique: async () => host,
      update: async ({ data }: { data: { inferenceResourceId: string } }) => Object.assign(host, data),
      updateMany: async () => ({ count: 1 }) },
    localInferenceResource: {
      findUnique: async ({ where }: { where: { publicKeyFingerprint: string } }) =>
        resources.get(where.publicKeyFingerprint),
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) =>
        [...resources.values()].find((resource) => resource.id === where.id),
      create: async ({ data }: {
        data: Omit<NonNullable<ReturnType<typeof resources.get>>, 'id' | 'capacity' | 'controlRevision'>
      }) => {
        const resource = { capacity: 1, controlRevision: 1, id: randomUUID(), ...data }
        resources.set(resource.publicKeyFingerprint, resource)
        return resource
      },
    },
  } as unknown as Prisma.TransactionClient
  const source = { kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
    billingSource: 'personal_plan' as const,
    profileId: host.personalProfileId, accountGeneration: 1, consentRevision: 1 }
  const attach = (inferenceSource: ExecutorInferenceSource, keys = generateKeyPairSync('ed25519')) => {
    const attachment = { hostId: host.id, organizationId: host.organizationId,
      connectionEpoch: '1', inferenceSource,
      publicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') }
    return attachLocalInferenceResource(tx, { host, attachment: { ...attachment,
      signature: signLocalInferenceResourceAttachment(attachment,
        keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url')) },
    controlRevision: 1, paused: false, healthReason: null })
  }
  return { host, resources, source, attach }
}

test('signed cloud attachments isolate generation capacity and retain old resources', async () => {
  const f = fixture()
  const keys = generateKeyPairSync('ed25519')
  const first = await f.attach(f.source, keys)
  assert.ok(first)
  assert.deepEqual(first.inferenceSource, f.source)
  assert.equal(await f.attach({ ...f.source, accountGeneration: 2 }, keys), null)
  const second = await f.attach({ ...f.source, accountGeneration: 2 })
  assert.ok(second)
  assert.notEqual(second.resourceId, first.resourceId)
  assert.equal(f.resources.size, 2)
  assert.equal(f.host.inferenceResourceId, second.resourceId)
  assert.ok([...f.resources.values()].some((resource) => resource.id === first.resourceId))
})

test('physical or direct Desktop hosts cannot attach a ChatGPT source; cloud cannot borrow weights', async () => {
  const f = fixture()
  assert.equal(await f.attach({ kind: 'local_weights' }), null)
  assert.equal(await f.attach({ ...f.source, profileId: randomUUID() }), null)
  f.host.role = 'local_weights'
  assert.equal(await f.attach(f.source), null)
  f.host.role = 'chatgpt'; f.host.transport = 'desktop'
  assert.equal(await f.attach(f.source), null)
  assert.equal(f.resources.size, 0)
})
