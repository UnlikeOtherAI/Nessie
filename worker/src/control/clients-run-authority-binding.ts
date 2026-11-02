import type { Prisma, PrismaClient } from '@prisma/client'
import { parseCommsEndpointAuthorityBinding, type CommsEndpointAuthorityBinding } from '@nessie/team-admin'
import { z } from 'zod'

const MetadataSchema = z.object({ clientsKickoff: z.object({ conversationId: z.string().uuid(),
  authority: z.unknown().optional() }) })

export const clientsKickoffAuthority = (metadata: unknown): CommsEndpointAuthorityBinding | null => {
  const parsed = MetadataSchema.safeParse(metadata)
  return parsed.success ? parseCommsEndpointAuthorityBinding(parsed.data.clientsKickoff.authority) : null
}

/** Restarts and continuations inherit only their original server-created wake's exact grant epoch. */
export const readClientsRunAuthoritySource = async (
  prisma: PrismaClient, input: { runId: string; agentId: string; organizationId: string; threadId?: string },
): Promise<{ binding: CommsEndpointAuthorityBinding; messageId: string; runId: string } | null> => {
  let id = input.runId
  const seen = new Set<string>()
  for (let depth = 0; depth < 50 && !seen.has(id); depth++) {
    seen.add(id)
    const run = await prisma.run.findFirst({ where: { id, agentId: input.agentId,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      thread: { channel: { organizationId: input.organizationId } } },
    select: { triggerMessageId: true, continuationOfRunId: true, restartOfRunId: true } })
    if (!run || run.continuationOfRunId && run.restartOfRunId) return null
    const parent = run.continuationOfRunId ?? run.restartOfRunId
    if (parent) { id = parent; continue }
    if (!run.triggerMessageId) return null
    const message = await prisma.message.findUnique({ where: { id: run.triggerMessageId },
      select: { metadata: true, role: true } })
    if (message?.role !== 'system') return null
    const binding = clientsKickoffAuthority(message.metadata)
    return binding?.organizationId === input.organizationId && binding.agentId === input.agentId
      ? { binding, messageId: run.triggerMessageId, runId: id } : null
  }
  return null
}

export const clientsAuthorityMetadata = (
  conversationId: string, authority?: CommsEndpointAuthorityBinding | null,
): Prisma.InputJsonObject => ({ clientsKickoff: { conversationId, ...(authority ? { authority } : {}) } })

export const readClientsRunAuthorityBinding = async (
  prisma: PrismaClient, input: { runId: string; agentId: string; organizationId: string; threadId?: string },
): Promise<CommsEndpointAuthorityBinding | null> => (await readClientsRunAuthoritySource(prisma,
    input))?.binding ?? null
