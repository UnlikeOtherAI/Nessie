import type { PrismaClient } from '@prisma/client'
import { AgentAvatarBackgroundColorSchema, AgentIdentityRecordSchema, type AgentIdentityRecord } from '@nessie/schemas'
import { agentActivityChannelWhere } from './agent-activity.js'
import {
  buildAgentEntitlementWhere, prepareAgentEntitlementScope, type AgentEntitlementScope,
} from './agent-list.js'

/** The catalogue's entitlement with a database projection that cannot read configuration. */
export const listAgentIdentities = async (
  prisma: PrismaClient, input: AgentEntitlementScope,
): Promise<AgentIdentityRecord[]> => {
  const scope = await prepareAgentEntitlementScope(prisma, { ...input, includeSystemManaged: true })
  if (!scope) return []
  const rows = await prisma.agent.findMany({
    where: buildAgentEntitlementWhere(scope),
    orderBy: { name: 'asc' },
    select: {
      id: true, name: true, role: true, agentKind: true, systemManaged: true, systemSlug: true,
      visibility: true, ownerUserId: true, provider: true, localInferenceBindingId: true,
      avatarAttachmentId: true, avatarBackgroundColor: true,
      bindings: { where: { channel: agentActivityChannelWhere(scope) },
        orderBy: { createdAt: 'asc' }, select: { channelId: true } },
    },
  })
  return rows.map(({ bindings, ...row }) => {
    const color = AgentAvatarBackgroundColorSchema.safeParse(row.avatarBackgroundColor)
    return AgentIdentityRecordSchema.parse({
      ...row, provider: row.provider ?? undefined,
      localInferenceBindingId: row.localInferenceBindingId ?? undefined,
      avatarBackgroundColor: color.success ? color.data : undefined,
      channelIds: bindings.map(binding => binding.channelId), retired: false,
    })
  })
}
