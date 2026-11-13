import { createHash } from 'node:crypto'
import type { ExecutorT3ToolRequest } from '@nessie/schemas/t3-session'
import { requireT3 } from './validation.js'

/** Stable transport identity only. Persisted broker comparisons own actor,
 * original input, HMAC, routing and replay; this digest authorizes none of them.
 * Do not include a transient tool-call ID or generate a new ID on an uncertain retry.
 */
export function t3ToolLaunchIdentity(request: ExecutorT3ToolRequest) {
  requireT3(request.method === 'orchestration.launchThread' && request.commandId
    && request.commandId === request.input.commandId, 'T3_COMMAND_ID_REQUIRED')
  const identity = JSON.stringify([request.executorId, request.environmentId, request.commandId])
  const digest = (domain: string) => createHash('sha256').update(domain).update('\0').update(identity).digest('hex')
  const reader = digest('nessie.t3.tool-launch.reader.v1').slice(0, 32)
  // UUIDv8 stores the domain-separated 128-bit reader digest in the existing UUID column.
  const readerId = `${reader.slice(0, 8)}-${reader.slice(8, 12)}-8${reader.slice(13, 16)}-`
    + `${((parseInt(reader[16]!, 16) & 3) | 8).toString(16)}${reader.slice(17, 20)}-${reader.slice(20)}`
  return { correlationId: `t3-tool-launch:${digest('nessie.t3.tool-launch.correlation.v1')}`, readerId }
}
