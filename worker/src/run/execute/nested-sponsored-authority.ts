import { isPersonalGuestBookingPurpose } from '@nessie/team-admin/personal-guest'
import { runTriggerContributorsAreCurrent } from '@nessie/db'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { AuthorizedActionContextSchema, parseAgentId, parseChannelId, parseUserId } from '@nessie/schemas'
import {
  createWorkerHumanAuthority, HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps,
} from '../human-authority.js'
import { revalidateChannelPolicyRun } from './channel-policy-admission.js'
import { admitTriggerMessageLineage } from './private-conversation-lineage.js'
import { revalidateUnattendedTriggerRunAdmission } from './scheduled-trigger-admission.js'

/** A child keeps its own tool identity. Recheck each retained sponsorship at its original destination. */
export const assertNestedSponsoredAuthority = async (deps: WorkerHumanAuthorityDeps, runId: string,
  mode: 'execution' | 'reply_claim' = 'execution'): Promise<void> => {
  const { prisma } = deps
  const roots = await prisma.$queryRaw<Array<{
    source: string; deliveryId: string; triggerId: string; rootId: string | null; requestId: string | null
  }>>`SELECT d.source, d.id AS "deliveryId", d.trigger_id AS "triggerId", COALESCE(resumed.id, root.id) AS "rootId",
      d.payload->>'serviceRequestId' AS "requestId"
    FROM independent_run_admission_receipts receipt
    JOIN agent_trigger_deliveries d ON d.id = ANY(receipt.trigger_delivery_ids)
    LEFT JOIN runs root ON root.trigger_delivery_id = d.id AND root.continuation_of_run_id IS NULL
      AND root.restart_of_run_id IS NULL AND (root.launch_parent_run_id IS NULL OR
        (d.source = 'agent.reminder' AND root.launch_parent_run_id::text = d.payload->>'parentRunId'))
    LEFT JOIN sms_operations op ON d.source IN ('personal_sms.booking_request','personal_voice.booking_request')
      AND op.organization_id::text = d.payload->>'organizationId' AND op.key = d.id
      AND op.input->>'rootRunId' = root.id::text AND op.kind = CASE d.source
        WHEN 'personal_sms.booking_request' THEN 'personal_booking' ELSE 'personal_voice_booking' END
    LEFT JOIN comms_service_requests service ON d.source = 'clients.service'
      AND service.id::text = d.payload->>'serviceRequestId' AND service.endpoint_id::text = d.payload->>'endpointId'
      AND service.organization_id::text = d.payload->>'organizationId' AND service.team_id::text = d.payload->>'teamId'
      AND service.agent_id = root.agent_id AND service.status = 'running'
    LEFT JOIN runs resumed ON resumed.id::text = COALESCE(service.run_id::text, op.input->>'runId')
      AND resumed.continuation_of_run_id IS NOT NULL
      AND resumed.thread_id = root.thread_id AND resumed.agent_id = root.agent_id
      AND resumed.authorization_origin = root.authorization_origin AND EXISTS (
        SELECT 1 FROM independent_run_admission_receipts bound WHERE bound.run_id = resumed.id AND bound.verified
          AND bound.nested_lineage->>'deliveryId' = d.id::text AND launch_run_contributors_current(resumed.id))
    WHERE receipt.run_id = ${runId}::uuid AND receipt.nested_lineage IS NOT NULL
      AND (d.source IN ('channel_policy','agent.reminder','clients.service',
        'personal_sms.booking_request','personal_voice.booking_request') OR (d.source LIKE 'event:%'
          AND EXISTS (SELECT 1 FROM agent_triggers rule WHERE rule.id = d.trigger_id AND rule.agent_id IS NOT NULL)))`
  if (!roots.length) return
  // Only the booking flow can transfer the phone operation and check its live
  // caller. A chat reply must not inherit that authority or call out under lock.
  if (mode === 'reply_claim' && roots.some(root => isPersonalGuestBookingPurpose(root.source))) {
    throw new HumanAuthorityDeferredError('denied')
  }
  if (!await runTriggerContributorsAreCurrent(prisma, runId)) throw new HumanAuthorityDeferredError('denied')
  for (const root of roots) {
    if (!root.rootId) throw new HumanAuthorityDeferredError('denied')
    const run = await prisma.run.findUniqueOrThrow({ where: { id: root.rootId }, select: {
      id: true, agentId: true, threadId: true, principalUserId: true, authorizationOrigin: true, triggerMessageId: true,
      thread: { select: { channel: { select: {
        id: true, organizationId: true, teamId: true, projectId: true, visibility: true, systemChannelType: true,
      } } } },
    } })
    const origin = AuthorizedActionContextSchema.safeParse(run.authorizationOrigin)
    if (!origin.success) throw new HumanAuthorityDeferredError('denied')
    const actor = origin.data
    const channel = run.thread.channel
    if (root.source === 'channel_policy') {
      if (actor.actionContext.purpose !== 'channel.policy' || run.triggerMessageId !== root.triggerId) {
        throw new HumanAuthorityDeferredError('denied')
      }
      const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: root.triggerId }, select: {
        agentId: true, role: true, userId: true, metadata: true, onBehalfOfUserId: true, channelDecision: true,
        basisScopes: true, disclosureSources: true,
      } })
      const consumedSources = createConsumedSourceSink()
      await admitTriggerMessageLineage(prisma, consumedSources, { ...kickoff, thread: { channel } })
      // The run authority reference omits routing. The contributor check bound this room to the original kickoff.
      actor.actionContext.channelId = parseChannelId(channel.id)
      await createWorkerHumanAuthority(deps, actor)()
      await revalidateChannelPolicyRun(prisma, {
        actorContext: actor, agentId: parseAgentId(run.agentId),
        principalUserId: run.principalUserId ? parseUserId(run.principalUserId) : undefined,
      }, { channel, consumedSources }, true)
    } else {
      if (!root.source.startsWith('event:') && actor.actionContext.purpose !== root.source) {
        throw new HumanAuthorityDeferredError('denied')
      }
      if (root.source === 'clients.service' && root.requestId) {
        actor.actionContext.clientsServiceRequestId = root.requestId
      }
      const status = await revalidateUnattendedTriggerRunAdmission(prisma, {
        agent: { id: run.agentId }, channel,
        run: { ...run, triggerId: root.triggerId, triggerDeliveryId: root.deliveryId },
      }, actor, deps.humanAuthorityAdmission)
      if (status !== 'admitted') throw new HumanAuthorityDeferredError('denied')
      await createWorkerHumanAuthority(deps, actor)()
    }
  }
}
