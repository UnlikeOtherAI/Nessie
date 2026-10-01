import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createAuthControlAdmitter, getAuthControl, getDispatchControl } from '@nessie/db'
import { parseApiRequestRateLimitHit, parseApiRequestRateLimitWindows,
  type ApiRequestRateLimitCounter } from '@nessie/config'
import { z } from 'zod'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
const bootSchema = z.object({ id: z.string().uuid(), generation: z.number().int().nonnegative(),
  expiresAt: z.number().int().positive() }).strict()

/** Real restricted dispatch registration; no test admission is fabricated. */
export const createOriginalApiBootFixture = async () => {
  requireIsolatedAuthFixture()
  const audience = process.env.NESSIE_SCOPE_AUDIENCE
  if (!audience) throw new Error('The isolated deployment audience is required.')
  const deployment = await createAuthControlAdmitter({ verify: async () => ({ kind: 'deployment_service',
    issuerId: 'nessie.deployment.service.v1', evidenceDigest: digest(audience), expiresAt: Date.now() + 30_000,
  }) }).admit(null)
  const instance = randomUUID()
  const token = randomBytes(32).toString('hex')
  const boot = bootSchema.parse(await getDispatchControl().registerWorkerBoot(deployment,
    { workerInstanceId: instance, token }))
  let expiresAt = boot.expiresAt
  const acquire = (maxLifetimeMs = 30_000) => createAuthControlAdmitter({ verify: async () => ({
    kind: 'worker_boot', issuerId: 'dispatch', principalId: instance, authorityRef: boot.id,
    authorityFence: String(boot.generation), evidenceDigest: digest(token),
    expiresAt: Math.min(expiresAt, Date.now() + maxLifetimeMs),
  }) }).admit(null)
  const heartbeat = async (): Promise<void> => {
    const renewed = bootSchema.parse(await getDispatchControl().heartbeatWorkerBoot(await acquire(),
      { workerBootId: boot.id, workerBootToken: token }))
    if (renewed.id !== boot.id || renewed.generation !== boot.generation) {
      throw new Error('The original fixture boot changed during its heartbeat.')
    }
    expiresAt = renewed.expiresAt
  }
  const counter: ApiRequestRateLimitCounter = Object.freeze(Object.assign(async (input: {
    bucket: Parameters<ApiRequestRateLimitCounter>[0]['bucket']; keyHash: string
  }) => parseApiRequestRateLimitHit(input.bucket,
    await getAuthControl().countRequestRateLimit(await acquire(), input)), {
    readWindows: async () => parseApiRequestRateLimitWindows(
      await getAuthControl().readRequestRateLimitWindows(await acquire(), {})),
  }))
  return Object.freeze({ bootId: boot.id, generation: boot.generation, acquire, heartbeat, counter })
}
