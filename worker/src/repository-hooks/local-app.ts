/** Owner-installed stdio app. No server, credential or launch path is selected by the model. */
import { generateKeyPairSync, privateDecrypt, type KeyObject } from 'node:crypto'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { RepositorySetupSchema, type RepositoryReply } from '@nessie/schemas'
import { HostFailure, hostRequest, repositoryRefusal } from './host.js'
import { inspect, install } from './sender.js'

const [origin, ...allowed] = process.argv.slice(2)
const requestSchema = z.object({
  setup: RepositorySetupSchema,
  sender: z.object({
    actor: z.string(), repositoryId: z.string(), hookId: z.string().optional(),
    triggerId: z.string().uuid(), sealed: z.string().max(512),
  }).strict().optional(),
}).strict()

// A one-use key belongs to this local stdio session. A restart fails closed.
const openSession = () => {
  let pending: { key: KeyObject; scope: string; expires: number } | undefined
  return async (input: unknown): Promise<RepositoryReply> => {
    try {
      const { setup, sender } = requestSchema.parse(input)
      if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin
        || !allowed.includes('https://' + setup.host + '/' + setup.repository)) throw new HostFailure(404)
      const request = await hostRequest(setup)
      if (!sender) {
        const identity = await inspect(request, setup)
        const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
        pending = { key: privateKey, scope: JSON.stringify([setup, identity.actor, identity.repositoryId]),
          expires: Date.now() + 120_000 }
        return { kind: 'inspected', identity, publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() }
      }
      const grant = pending
      pending = undefined
      if (!grant || grant.expires <= Date.now()
        || grant.scope !== JSON.stringify([setup, sender.actor, sender.repositoryId])) throw new HostFailure(0)
      const url = origin + '/api/triggers/' + sender.triggerId + '/webhook'
      const secret = privateDecrypt({ key: grant.key, oaepHash: 'sha256', oaepLabel: Buffer.from(url) },
        Buffer.from(sender.sealed, 'base64'))
      try {
        return await install(request, setup, sender, url, secret.toString())
      } finally { secret.fill(0) }
    } catch (error) {
      return repositoryRefusal(error)
    }
  }
}
const call = openSession()

const rpc = z.object({ id: z.union([z.number(), z.string()]), method: z.string(),
  params: z.object({ name: z.string().optional(), arguments: z.unknown(),
    protocolVersion: z.string().optional() }).optional() })

for await (const line of createInterface({ input: process.stdin })) {
  let message
  try { message = rpc.parse(JSON.parse(line)) } catch { continue }
  const { id, method, params } = message
  let result: unknown
  if (method === 'initialize') result = { protocolVersion: params?.protocolVersion ?? '2025-03-26',
    capabilities: { tools: {} }, serverInfo: { name: 'nessie-repository', version: '1' } }
  else if (method === 'tools/list') result = { tools: [
    { name: 'setup', inputSchema: { type: 'object' }, description: 'Managed by Nessie project trigger setup.' },
  ] }
  else if (method === 'ping') result = {}
  else if (method === 'tools/call' && params?.name === 'setup') {
    result = { content: [{ type: 'text', text: JSON.stringify(await call(params.arguments)) }] }
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result }
    : { error: { code: -32601, message: 'Method unavailable' } }) }) + '\n')
}
