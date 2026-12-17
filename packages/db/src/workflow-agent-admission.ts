import { Prisma } from '@prisma/client'

type Actor = { actor: { actorType: string; actorId: string }; tenant?: { teamId?: string; organizationId: string }
  actionContext?: { effectiveUserId?: string; purpose?: string } }

/** NULL means this root belongs to another admission path. False must win
 * over older queue receipts after revocation, cancellation or substitution. */
export function workflowAgentAdmission(kickoff?: { actorContext?: Actor; messageId?: string;
  batchMessageIds?: string[]; promptOverride?: string }) {
  const actor = kickoff?.actorContext
  const bound = !kickoff ? Prisma.sql`true` : Prisma.sql`
    ${actor?.actionContext?.purpose === 'workflow.agent' && actor.actor.actorType === 'agent'}
    AND a.agent_id::text = ${actor?.actor.actorId ?? null}::text
    AND a.message_id::text = ${kickoff.messageId ?? null}::text
    AND a.delegated_actor_id::text = ${actor?.actionContext?.effectiveUserId ?? null}::text
    AND d.team_id::text = ${actor?.tenant?.teamId ?? null}::text
    AND d.organization_id::text = ${actor?.tenant?.organizationId ?? null}::text
    AND ${(kickoff.batchMessageIds ?? []).every(id => id === kickoff.messageId) && !kickoff.promptOverride}`
  return Prisma.sql`(
    SELECT COALESCE((${bound}) AND a.message_id = r.trigger_message_id AND a.thread_id = r.thread_id
      AND a.agent_id = r.agent_id AND r.trigger_id IS NULL AND r.trigger_delivery_id IS NULL
      AND w.delegated_actor_id = a.delegated_actor_id AND w.status IN ('running','waiting','pending')
      AND i.revoked_at IS NULL AND w.grant_id IS NOT DISTINCT FROM a.grant_id
      AND (w.event = 'manual' OR (i.grant_id = a.grant_id AND i.responsible_actor_id = a.delegated_actor_id))
      AND m.role = 'system' AND m.thread_id = r.thread_id AND m.user_id IS NULL
      AND agent.team_id = d.team_id AND agent.organization_id = d.organization_id AND agent.deleted_at IS NULL,
      false)
    FROM workflow_agent_requests a
    JOIN workflow_runs_v2 w ON w.id = a.workflow_run_id
    JOIN workflow_installations_v2 i ON i.id = w.installation_id AND i.revision_id = w.revision_id
    JOIN workflow_revisions rev ON rev.id = w.revision_id
    JOIN workflow_definitions d ON d.id = rev.definition_id
    LEFT JOIN messages m ON m.id = a.message_id
    LEFT JOIN agents agent ON agent.id = a.agent_id
    WHERE a.run_id = r.id
  )`
}
