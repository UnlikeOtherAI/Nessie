import { createConnection } from 'node:net'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { digest } from './dev-ticket-workspace.js'
import type { TicketWriter } from './dev-ticket-writer.js'

// This endpoint belongs to the operator of the dedicated workspace, outside
// both the agent sandbox and the personal T3 MCP connection. There is no
// ambient shell, setup credential, MCP token or model-supplied endpoint.
export type HostOperation =
  | { action: 'claim' }
  | { action: 'lookup' }
  | { action: 'fence'; threadId: string | null; pendingTurn: string | null; publicationHead: string | null }
  | { action: 'review'; head: string; number: number; key: string; url: string;
      policy: { versionId: string; provider: string; model: string }; findings: Record<string, string> }

export function hostRequest(writer: TicketWriter, operation: HostOperation) {
  const { id, organizationId, teamId, projectId, taskId, workId, generation, assignmentRevision,
    machineId, requestKey, branch, intent } = writer
  const { instanceId, environmentId, t3ProjectId, policy, repository } = intent
  return { version: 1, organizationId, teamId, projectId, taskId, workId, generation, assignmentRevision,
    machineId, instanceId, environmentId, t3ProjectId, policy, repository, branch, requestKey,
    clientRequestId: id, ...operation }
}
export type TicketHost = (request: ReturnType<typeof hostRequest>) => Promise<unknown>
const unavailable = () => new Error('The isolated Computer has not confirmed this operation.')
export function controlSocket() {
  const path = process.env.NESSIE_TICKET_HOST_SOCKET
  if (!path || !isAbsolute(path)) throw unavailable()
  return path
}
export const ticketHost: TicketHost = async input => {
  const path = controlSocket()
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path })
    const deadline = setTimeout(() => socket.destroy(unavailable()), 15_000)
    let result = ''
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(JSON.stringify(input) + '\n'))
    socket.on('data', chunk => {
      result += chunk
      if (result.length > 64_000) socket.destroy(unavailable())
      else if (result.endsWith('\n')) {
        try { resolve(JSON.parse(result)) } catch { reject(unavailable()) }
        socket.destroy()
      }
    })
    socket.on('error', () => reject(unavailable()))
    socket.on('close', () => { clearTimeout(deadline); reject(unavailable()) })
  })
}

export async function hostReceipt<T extends z.ZodTypeAny>(writer: TicketWriter, operation: HostOperation,
  schema: T, host: TicketHost = ticketHost): Promise<z.output<T>> {
  const request = hostRequest(writer, operation)
  const receipt = z.object({ binding: z.literal(digest(request)), result: schema }).strict()
    .safeParse(await host(request))
  if (!receipt.success) throw unavailable()
  return receipt.data.result
}
export const claimBranch = (writer: TicketWriter, host?: TicketHost) =>
  hostReceipt(writer, { action: 'claim' }, z.object({
    exclusive: z.literal(true), branchOnly: z.literal(true), isolated: z.literal(true),
  }).strict(), host)

export async function shutdownWriter(writer: TicketWriter, host?: TicketHost) {
  const thread = z.string().min(1).max(1024).nullable()
  // A lost launch reply is resolved against the original host ledger. Lookup
  // cannot start a thread, and an empty lookup alone never releases a claim.
  const threadId = writer.sessionId ?? (await hostReceipt(writer, { action: 'lookup' },
    z.object({ threadId: thread }).strict(), host)).threadId
  const result = await hostReceipt(writer, { action: 'fence', threadId, pendingTurn: writer.pendingTurn,
    publicationHead: writer.publication?.head ?? null },
    z.object({ threadId: thread, stopped: z.literal(true), queueDisabled: z.literal(true),
      writesRevoked: z.literal(true), replayBlocked: z.literal(true),
      publicationNeverDispatched: z.literal(true).optional(),
      noWork: z.boolean() }).strict(), host)
  if (threadId && threadId !== result.threadId || !result.threadId && !result.noWork
    || result.noWork && (writer.observed || writer.prNumber || writer.lastRunId && writer.worktree)) throw unavailable()
  return result
}
