import assert from 'node:assert/strict'
import type { DecisionModelClient, HumanAuthorityAdmission, ModelClient, PgRealtimeTransport } from '@nessie/runtime'
import { OrchestrateDecideJobPayloadSchema, type OrchestrateDecideJobPayload } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import type { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import type { RouteDeps } from '../../../api/src/routes/types.js'
import { mintAgentAccessCredential } from '../../../api/src/services/mcp-agent/agent-credential.js'
import { createUoaIdentityDirectory } from '../../../api/src/services/uoa-identity-directory.js'
import { executeOrchestrateDecideJob } from '../../src/run/orchestrate.js'

/**
 * A message an app the person connected over MCP sends for them, by the real
 * path: a `channels_write` credential, the real MCP endpoint and tool, and the
 * decide job the send queued, run by the worker's own seam.
 */

type Scope = { organizationId: string; projectId: string; teamId: string; userId: string }

/** What the chat and MCP routes need beside the fixture server's own context. */
export const chatRouteDeps = (base: RouteDeps): RouteDeps => ({ ...base, sharedModelClient: null,
  messageMemoryCaptureConfig: null, personDisplays: createLivePersonDisplayResolver(),
  uoaIdentityDirectory: createUoaIdentityDirectory() })

/** One send by an app the person just connected: its credential, and what the tool answered. */
export const sendFromConnectedApp = async (
  prisma: PrismaClient,
  api: Pick<Awaited<ReturnType<typeof triggerResourceApi>>, 'callTool'>,
  scope: Scope,
  input: { threadId: string; content: string; rootMessageId?: string },
) => {
  const { credential, token } = await mintAgentAccessCredential(prisma, { ...scope,
    label: 'Conversation fixture', scopes: ['channels_write'] })
  const name = 'nessie_channels_message_send'
  const result = await api.callTool(token, name, input)
  assert.equal(typeof result.messageId, 'string', JSON.stringify(result))
  return { credentialId: credential.id, messageId: result.messageId as string, name, result }
}

/** The decide job a chat send queued for its message. */
export const decideJobOf = async (prisma: PrismaClient, messageId: string) => {
  const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `orchestrate:${messageId}` } })
  return { job, payload: OrchestrateDecideJobPayloadSchema.parse(job.payload) }
}

/** Run that job; without a decision client the room answers by its structural rules. */
export const runDecideJob = async (prisma: PrismaClient, payload: OrchestrateDecideJobPayload,
  clients: { decisionClient?: DecisionModelClient; humanAuthorityAdmission?: HumanAuthorityAdmission } = {}) => {
  const realtimeTransport = { publishWs: async () => {}, publishSse: async () => {} } as unknown as PgRealtimeTransport
  const modelClient = { chat: async () => '{"action":"none"}' } as unknown as ModelClient
  await executeOrchestrateDecideJob({ prisma, realtimeTransport, modelClient, ...clients }, payload)
}
