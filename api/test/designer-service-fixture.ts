import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ModelClient } from '@nessie/runtime'
import { streamDesignerChat } from '../src/services/designer.js'
import type { ChatEventStream } from '../src/services/chat-tool-loop.js'
import type { DesignerChatInput } from '../src/services/designer-prompt.js'

export const organizationId = '00000000-0000-4000-8000-000000000001'
export const userId = '00000000-0000-4000-8000-000000000002'

export const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId },
  tenant: { organizationId },
  actionContext: { requestId: 'req-designer-test' },
}

export const baseFormState: DesignerChatInput['formState'] = {
  name: '',
  role: '',
  systemPrompt: '',
  provider: '',
  model: '',
  tools: {},
}

/**
 * Minimal SSE body: a single `[DONE]` line, so `streamModelTurn` returns
 * immediately with no tool calls and the loop exits after one round.
 */
export const fakeDoneResponse = (): Response => {
  const encoder = new TextEncoder()
  let sent = false
  const reader = {
    read: async () => {
      if (sent) return { done: true, value: undefined }
      sent = true
      return { done: false, value: encoder.encode('data: [DONE]\n\n') }
    },
    releaseLock: () => {},
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

export const fakeToolResponse = (name: string, args: Record<string, unknown>, id: string): Response => {
  const chunk = JSON.stringify({
    choices: [{ delta: { tool_calls: [{
      function: { arguments: JSON.stringify(args), name }, id, index: 0,
    }] } }],
  })
  const encoder = new TextEncoder()
  let sent = false
  const reader = {
    read: async () => {
      if (sent) return { done: true, value: undefined }
      sent = true
      return { done: false, value: encoder.encode(`data: ${chunk}\n\ndata: [DONE]\n\n`) }
    },
    releaseLock: () => {},
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

/**
 * The registry reads `loadAgentToolCatalog` performs. A cast fake is unityped,
 * so a delegate it does not model is a runtime TypeError — this pair is exactly
 * what the catalogue queries, and the connector row proves the service reads
 * the organisation's own rows rather than a client-supplied list.
 */
export const EXECUTOR_ID = '7a1b3c8a-0000-4000-8000-0000000012ab'

export const executorRow = {
  authorizationRevision: 2,
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  id: EXECUTOR_ID,
  label: 'Ondrej’s Mac',
  lastSeenAt: new Date('2026-09-18T08:00:00.000Z'),
  machineKeyFingerprint: null,
  organizationId,
  // What a list read includes so the row can say how its reader reaches it.
  pairingOwner: { displayName: 'Ondrej', id: userId },
  pairingOwnerUserId: userId,
  platformFacts: null,
  profiles: ['workspace_sandbox'],
  privateAssignments: [],
  project: null,
  projectAccess: [],
  projectId: null,
  scopeKind: 'organization' as const,
  status: 'online' as const,
  statusDetail: null,
  teamAccess: null,
  updatedAt: new Date('2026-09-18T08:00:00.000Z'),
}

/**
 * The sidebar face holds no tools at all, so the only way it can ever learn an
 * executor exists is the catalogue block. This fake therefore models the
 * executor reads as well as the tool ones: the pair is exactly what the
 * service queries, and a delegate it does not model is a runtime TypeError.
 */
export const fakePrisma = (overrides: { failExecutors?: boolean; withExecutors?: boolean } = {}): PrismaClient => ({
  executor: {
    findFirst: async () => {
      if (overrides.failExecutors) throw new Error('executor read failed')
      return overrides.withExecutors ? executorRow : null
    },
    findMany: async () => {
      if (overrides.failExecutors) throw new Error('executor read failed')
      return overrides.withExecutors ? [executorRow] : []
    },
    findUnique: async () => ({ localMcp: [], localMcpObservedAt: null }),
    updateMany: async () => ({ count: 0 }),
  },
  executorAgentOperationGrant: { findMany: async () => [] },
  executorCapabilityRevision: { findMany: async () => [] },
  executorTeamAccess: { findUnique: async () => null },
  executorPrivateAssignment: { findFirst: async () => null, findMany: async () => [] },
  executorSession: { findMany: async () => [] },
  organizationMember: {
    findFirst: async () => ({ id: 'membership' }),
    findUnique: async () => ({ deactivatedAt: null, role: 'owner' }),
  },
  organization: {
    // Exercise the local-install authorization path instead of letting a
    // missing organization row make the executor appear inaccessible.
    findUnique: async () => ({ externalOrgId: null }),
  },
  projectMember: { findMany: async () => [], findUnique: async () => null },
  toolRegistryEntry: {
    findMany: async (args: { where?: { builtin?: boolean } }) =>
      (args.where?.builtin === true
        ? []
        : [
            {
              description: 'Create a ticket in the tracker.',
              enabled: true,
              handlerKind: 'mcp',
              id: '5e1b3c8a-0000-4000-8000-00000000abcd',
              label: 'Ticket create',
              metadata: null,
              source: 'mcp_remote',
              status: 'active',
              toolId: 'ticket_create',
            },
          ]),
  },
} as unknown as PrismaClient)

export const createFakeReply = (): { chunks: string[]; reply: ChatEventStream } => {
  const chunks: string[] = []
  const reply: ChatEventStream = {
    open: () => {},
    write: (event, data) => { chunks.push(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) },
    close: () => {},
  }
  return { chunks, reply }
}

export const runDesignerChat = async (
  input: DesignerChatInput,
  responses: Response[] = [fakeDoneResponse()],
  prismaOverrides: { failExecutors?: boolean; withExecutors?: boolean } = {},
): Promise<{
  calls: number
  systemPromptSent: string
  messagesSent: Array<{ content: string | null; role: string }>
}> => {
  let capturedMessages: Array<{ content: string | null; role: string }> = []
  let calls = 0
  const modelClient = {
    chatModel: 'test-chat-model',
    fetchCompletion: async (body: Record<string, unknown>) => {
      calls += 1
      capturedMessages = body['messages'] as typeof capturedMessages
      return responses.shift() ?? fakeDoneResponse()
    },
    usage: { record: () => {} },
  } as unknown as ModelClient

  const { reply } = createFakeReply()

  await streamDesignerChat(
    reply,
    input,
    modelClient,
    {
      actorContext,
      designerModel: 'test-chat-model',
      ledgerIdentity: null,
      modelProvider: 'openai',
      prisma: fakePrisma(prismaOverrides),
    },
  )

  const systemMessage = capturedMessages.find((m) => m.role === 'system')
  assert.ok(systemMessage, 'a system message was sent to the model')
  return { calls, systemPromptSent: systemMessage!.content ?? '', messagesSent: capturedMessages }
}

