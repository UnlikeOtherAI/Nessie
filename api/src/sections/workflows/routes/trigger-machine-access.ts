import type { FastifyInstance } from 'fastify'
import { ExecutorError } from '@nessie/executor-manage'
import {
  isAdminActor,
  PreparedStandingPolicyResponseSchema,
  PrepareStandingPolicyBodySchema,
} from '@nessie/schemas'
import { prepareStandingPolicy, StandingPolicyRefusal } from '@nessie/team-admin'
import { z } from 'zod'

import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { parseRequest, sendApiError, sendCreated } from '../../../platform/http.js'
import { sendExecutorError } from '../../../routes/executor-route-errors.js'
import type { WorkflowsSectionDeps } from '../deps.js'

export type TriggerMachineAccessRoutesDeps = Pick<
  WorkflowsSectionDeps,
  'prisma' | 'requireActorContext'
>

const TriggerIdParamsSchema = z.object({ triggerId: NonEmptyStringSchema })

/**
 * A ticket trigger's standing machine access, prepared by its author from the
 * trigger's Machine access section
 * (docs/plans/2026-09-23-ticket-driven-agents/machine-access.md → "Prepare
 * and confirm"; docs/standards/ticket-work.md).
 *
 * Author-only, not owner-only like the rest of the Triggers routes: the work
 * would run on the author's own machines as them, and anyone else preparing
 * it would learn which private machines they have. The answer carries the
 * confirmation token to the author's own browser, as preparing any executor
 * access change does, and the card that says in plain words what they would
 * agree to; they confirm it through `POST
 * /api/executor-access-changes/:id/confirm` with their password, which
 * applies every machine's assignment, grant and tool enablement and the
 * policy in one transaction.
 */
export const registerTriggerMachineAccessRoutes = (
  app: FastifyInstance,
  deps: TriggerMachineAccessRoutesDeps,
): void => {
  const { prisma, requireActorContext } = deps

  app.post('/triggers/:triggerId/machine-access', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (actorContext.actor.actorType !== 'user') {
      sendApiError(reply, 403, 'MACHINE_ACCESS_REFUSED', 'Only a person can set up machine access.')
      return reply
    }
    const parsed = parseRequest(
      { params: TriggerIdParamsSchema, body: PrepareStandingPolicyBodySchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { triggerId } = parsed.params
    const { body } = parsed
    try {
      const prepared = await prepareStandingPolicy(prisma, actorContext, { ...body, triggerId }, {
        isOrganizationAdmin: isAdminActor(actorContext),
      })
      return sendCreated(reply, PreparedStandingPolicyResponseSchema.parse({
        accessChangeId: prepared.accessChangeId,
        card: prepared.card,
        confirmationToken: prepared.confirmationToken,
        expiresAt: prepared.expiresAt.toISOString(),
        policyId: prepared.policyId,
        requiresFreshVerification: true,
      }))
    } catch (error) {
      if (error instanceof StandingPolicyRefusal) {
        const status = error.message === 'Trigger not found.' ? 404 : 400
        sendApiError(reply, status, status === 404 ? 'TRIGGER_NOT_FOUND' : error.code, error.message, undefined,
          error.machines.length > 0 ? { machines: error.machines } : undefined)
        return reply
      }
      if (error instanceof ExecutorError && sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
