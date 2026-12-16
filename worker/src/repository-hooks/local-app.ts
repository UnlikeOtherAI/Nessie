/** Owner-installed stdio app. No server, credential or launch path is selected by the model. */
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { openRepositorySession } from './session.js'

const [origin, ...allowed] = process.argv.slice(2)
const call = openRepositorySession(origin, allowed)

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
