import type { Prisma, PrismaClient } from '@prisma/client'
import { queueUserAlertDelivery } from '@nessie/runtime'

/**
 * "<trigger> needs machine access: ask the machines' owner to set it up, from
 * the trigger's page or the Agent Designer": the attention item a ticket
 * trigger an agent set up for someone leaves with that person
 * (docs/plans/2026-09-23-ticket-driven-agents/setup-and-ui.md → "The
 * project-operator capability"). The agent acted as them, but machine access
 * stays the machines' owner's: no agent may set it up, so the person is told,
 * once per trigger, where to do it.
 *
 * A durable bell row and its live `alert.created` frame — no push. The frame
 * was withheld while this kind shipped with its reader (an older replica must
 * not be handed a kind it had never seen); every deployed build now knows it,
 * and the frame carries only ids, so it is inert to any reader. The row
 * surfaces while the trigger's agent is live, no standing policy for the
 * trigger is preparing or live, and the person can still open it
 * (`packages/db/src/user-alerts.ts`).
 */
export const triggerMachineAccessEventKey = (triggerId: string): string =>
  `trigger-machine-access:${triggerId}`

export const raiseTriggerMachineAccessAttention = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    /** The agent that set the trigger up, named on the row. */
    actorAgentId: string | null
    organizationId: string
    projectId: string | null
    triggerId: string
    /** The person it was set up for. */
    userId: string
  },
): Promise<void> => {
  // `user_alerts` is unique on (user_id, event_key): one item per trigger, however often it is asked.
  const created = await prisma.userAlert.createManyAndReturn({
    data: [{
      actorAgentId: input.actorAgentId,
      eventKey: triggerMachineAccessEventKey(input.triggerId),
      kind: 'trigger_machine_access',
      organizationId: input.organizationId,
      projectId: input.projectId,
      triggerId: input.triggerId,
      userId: input.userId,
    }],
    skipDuplicates: true,
    select: { id: true },
  })
  await queueUserAlertDelivery(prisma, created)
}
