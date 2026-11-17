import type { QueryClient } from '@tanstack/react-query'
import type { MeResponse } from '@nessie/schemas'
import { ShellDirectorySchema } from '@nessie/schemas'
import type { z } from 'zod'
import { seedCompositeMember } from '../composite-cache'
import { userKeys } from '../users/keys'
import { agentKeys } from '../agents/keys'
import { channelKeys } from '../channels/keys'
import { projectKeys } from '../projects/keys'
import { teamKeys } from '../team/keys'
import { favoriteKeys } from '../favorites/keys'
import { personalAssistantKeys } from '../personal-assistant/keys'
import { integratedProductsKey } from '../integrations/keys'

/** Cached shell people never publish into the current addressing-roster key. */
export const seedShellDirectory = (client: QueryClient, data: z.infer<typeof ShellDirectorySchema>,
  generation: string | null, me: MeResponse | null) => {
      const members = [
        [userKeys.display, 'people'], [agentKeys.retired(generation), 'retiredAgentIds'],
        [channelKeys.all, 'channels'], [projectKeys.all, 'projects'], [teamKeys.all, 'teams'],
        [favoriteKeys.all, 'favorites'], [personalAssistantKeys.all, 'personalAssistant'],
        [agentKeys.identities, 'agentIdentities'],
      ] as const
      for (const [queryKey, member] of members) seedCompositeMember(client, queryKey, data, member)
      if (me) seedCompositeMember(client, integratedProductsKey({ userId: me.user.id,
        organizationId: me.context.organizationId,
        teamId: me.context.teamId, isOrganizationAdmin: me.user.roleIds.some(role => role === 'owner' || role === 'admin')
      }), data, 'products')
  return members
}
