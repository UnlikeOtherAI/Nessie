import type { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseUserId, type WsScope } from '@nessie/schemas'

export type AppConnectionAnnounceDeps = {
  prisma: Pick<PrismaClient, 'agentAppConnectionRequest'>
  realtimeHub: {
    publishWs: (scopes: WsScope[], input: { data: unknown; event: string }) => Promise<unknown>
  }
}

/** Publish only after the state commits. Every recipient re-reads through current ACLs. */
export const announceAppConnectionRequest = async (
  deps: AppConnectionAnnounceDeps,
  requestId: string,
): Promise<void> => {
  try {
    const request = await deps.prisma.agentAppConnectionRequest.findUnique({
      where: { id: requestId },
      select: { organizationId: true, requestedByUserId: true },
    })
    if (!request) return
    await deps.realtimeHub.publishWs([{
      kind: 'user',
      organizationId: parseOrganizationId(request.organizationId),
      userId: parseUserId(request.requestedByUserId),
    }], { event: 'app.connection.updated', data: { requestId } })
  } catch {
    // The connection is already saved. Never log OAuth/client material from an error.
    console.error('[app-connect] realtime update failed after commit', { requestId })
  }
}
