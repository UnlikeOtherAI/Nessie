import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { REPOSITORY_SETUP_SERVER, RepositoryReplySchema, type RepositoryReadback, type RepositoryReply, type RepositorySetup } from '@nessie/schemas'
import type { ExecutorCommandDispatch, ExecutorCommandTarget } from './executor-command-dispatch.js'

export type RepositoryComputer = (input: {
  setup: RepositorySetup
  attemptId: string
  readback?: RepositoryReadback
  sender?: RepositoryReadback & { generation: string; expiresAt: number; sealed: string }
}, signal?: AbortSignal) => Promise<RepositoryReply | { kind: 'choose'; executorIds: string[] }>

const response = z.object({ success: z.literal(true),
  content: z.tuple([z.object({ type: z.literal('text'), text: z.string().max(4096) })]) })

export const repositoryComputer = (
  target: ExecutorCommandTarget, executorId: string, dispatch: ExecutorCommandDispatch,
  finish: (id: string, success: boolean) => Promise<void>,
): RepositoryComputer => async (input, signal) => {
  if (input.setup.executorId && input.setup.executorId !== executorId) return { kind: 'refused', reason: 'offline' }
  const args = JSON.parse(JSON.stringify(input)) as Record<string, unknown>
  const outcome = await dispatch(target, 'agent_trigger_create', {
    server: REPOSITORY_SETUP_SERVER, tool: 'setup', arguments: args,
  }, randomUUID(), { signal, ...(input.sender ? {
    repositoryInstallId: input.attemptId, expiresBy: new Date(input.sender.expiresAt),
  } : {}) })
  if (outcome.kind === 'expired') {
    await finish(outcome.toolCallRecordId, false)
    return { kind: 'refused', reason: 'uncertain' }
  }
  const { result } = outcome
  let reply: RepositoryReply = { kind: 'refused', reason: input.sender ? 'uncertain' : 'offline' }
  try {
    if (!result.success) throw new Error('No Computer receipt')
    const document = response.parse(JSON.parse(result.output))
    reply = RepositoryReplySchema.parse(JSON.parse(document.content[0].text))
  } catch { /* Never forward raw host output or schema errors. */ }
  if (input.sender && (reply.kind === 'inspected' || (reply.kind === 'refused' && reply.reason === 'offline'))) {
    reply = { kind: 'refused', reason: 'uncertain' }
  }
  if (result.toolCallRecordId) await finish(result.toolCallRecordId, reply.kind !== 'refused')
  return reply
}

export const offerRepositoryComputer = (
  bindings: Array<{ id: string; operationKey: string; executorId: string;
    executor: { pairingOwnerUserId: string | null }; capabilityRevision: { descriptor: unknown } | null }>,
  owner: string | undefined, servers: (descriptor: unknown) => readonly string[], dispatch: ExecutorCommandDispatch,
  finish: (id: string, success: boolean) => Promise<void>,
): RepositoryComputer | undefined => {
  const binding = bindings.find(row => row.operationKey === 'mcp.call' && owner && row.executor.pairingOwnerUserId === owner
    && servers(row.capabilityRevision?.descriptor).includes(REPOSITORY_SETUP_SERVER))
  return binding ? repositoryComputer({ operationKey: 'mcp.call', bindingId: binding.id, sessionId: null,
    sessionProfile: null, codingSessionsServer: null }, binding.executorId, dispatch, finish) : undefined
}
