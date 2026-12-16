import { generateKeyPairSync, privateDecrypt, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { EXECUTOR_MCP_CALL_TIMEOUT_MS, RepositoryInstallSchema, RepositorySetupSchema, type RepositoryReply } from '@nessie/schemas'
import { HostFailure, hostRequest, repositoryRefusal } from './host.js'
import { inspect, install } from './sender.js'

const requestSchema = z.object({
  attemptId: z.string().uuid(), setup: RepositorySetupSchema,
  sender: z.object({
    generation: z.string().uuid(), expiresAt: z.number().int().positive(),
    plan: RepositoryInstallSchema, callbackId: z.string().uuid().optional(),
    actor: z.string(), repositoryId: z.string(), hookId: z.string().optional(),
    triggerId: z.string().uuid(), sealed: z.string().max(512),
  }).strict().optional(),
}).strict()

// A one-use key belongs to this local stdio session. A restart fails closed.
export const openRepositorySession = (
  origin: string | undefined, allowed: string[], getRequest = hostRequest, clock = Date.now,
) => {
  const repositories = new Set(allowed.map(url => url.toLowerCase()))
  const pending = new Map<string, { key: KeyObject; scope: string; expires: number }>()
  return async (input: unknown): Promise<RepositoryReply> => {
    try {
      const { setup, sender, attemptId } = requestSchema.parse(input)
      for (const [id, grant] of pending) if (grant.expires <= clock()) pending.delete(id)
      if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin
        || !repositories.has('https://' + setup.host + '/' + setup.repository.toLowerCase())) throw new HostFailure(404)
      const request = await getRequest(setup)
      if (!sender) {
        if (pending.has(attemptId) || pending.size >= 64) throw new HostFailure(0)
        const identity = await inspect(request, setup)
        const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
        pending.set(attemptId, { key: privateKey, scope: JSON.stringify([setup, identity.actor, identity.repositoryId]),
          expires: clock() + EXECUTOR_MCP_CALL_TIMEOUT_MS - 5_000 })
        return { kind: 'inspected', identity, publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() }
      }
      const grant = pending.get(attemptId)
      if (!grant || sender.generation !== attemptId || grant.expires <= clock()
        || grant.scope !== JSON.stringify([setup, sender.actor, sender.repositoryId])) throw new HostFailure(0)
      pending.delete(attemptId)
      const url = origin + '/api/triggers/' + sender.triggerId + '/webhook'
      const secret = privateDecrypt({ key: grant.key, oaepHash: 'sha256', oaepLabel: Buffer.from(url) },
        Buffer.from(sender.sealed, 'base64'))
      try {
        // Leave one full request timeout before the worker can reassign
        // the lease. A slow list or readback never authorizes a late write.
        const deadline = Math.min(grant.expires, sender.expiresAt)
        return await install((path, method, body) => {
          if (method && method !== 'GET' && clock() + 10_000 >= deadline) throw new HostFailure(0)
          return request(path, method, body)
        }, setup, sender, url, secret.toString())
      } finally { secret.fill(0) }
    } catch (error) {
      return repositoryRefusal(error)
    }
  }
}
