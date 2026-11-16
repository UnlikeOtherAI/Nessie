import { NessieRecruitKeySchema } from '@nessie/schemas'
import { hireNessieRecruit, NessieRecruitError } from '@nessie/team-admin'

import { createNessieRecruitDeps } from '../../services/nessie-recruits.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * Hiring an agent Nessie provides, as the person's own Hire does
 * (docs/standards/nessie-recruits.md): the same function, the same authority,
 * in the connection's team. It is `clients_write` because a recruit is made to
 * work the team's Clients channels; no scope reaches agents in general, and
 * the person's own right to add an agent to the team stays the ceiling.
 */
export const recruitTools = (): McpToolDefinition[] => [
  {
    description:
      'Hire an agent Nessie provides into this team, as the Hire button in the Agent Store does. '
      + 'recruit "sales-director" makes the Sales Director: a shared agent of the team, owned by you, '
      + 'that reads its sales method at the start of every task. If the team already has it, that agent '
      + 'is returned with created false. The result lists what is still to set up; each step is done by a '
      + 'person in Nessie, and none is granted by hiring.',
    effect: 'write',
    inputSchema: { recruit: NessieRecruitKeySchema },
    name: 'nessie_recruit_hire',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      if (!context.knowledge || !context.fileService) {
        return { error: 'Agents cannot be added on this deployment: its document storage is not configured.' }
      }
      const deps = createNessieRecruitDeps({
        fileService: context.fileService, knowledge: context.knowledge.provider, prisma: context.prisma,
      })
      try {
        return await hireNessieRecruit(context.prisma, deps, context.actorContext, input.recruit as string)
      } catch (error) {
        if (error instanceof NessieRecruitError) return { error: error.message, code: error.code }
        throw error
      }
    },
    title: 'Hire an agent Nessie provides',
  },
]
