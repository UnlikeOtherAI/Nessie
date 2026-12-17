import type { DevTicketIsolation, Prisma } from '@prisma/client'
import { readTicketWorkspaces } from '../../ticket-workspace-policy.js'

// The enrollment transaction already holds the exclusive policy fence. An inspection
// alone is not delivery. Correlate each legacy attempt with its own accepted graph,
// delivery and source, even after the short-lived relay spool has been retired.
export async function hasOutstandingLaunch(tx: Prisma.TransactionClient,
  row: Omit<DevTicketIsolation, 'secretRef'>, projects: string[]) {
  const { environmentId, machineId, organizationId, teamId } = row
  const policies = (await readTicketWorkspaces()).filter(p => projects.includes(p.projectId)
    || p.repository.host.toLowerCase() === row.host.toLowerCase() && p.repository.repositoryId === row.repositoryId)
    .map(p => ({ machine: p.machineId, environment: p.t3EnvironmentId ?? p.environmentId, project: p.t3ProjectId }))
  const [running] = await tx.$queryRaw<{ found: number }[]>`
    WITH attempts AS (
      SELECT c.executor_id,c.environment_id,c.launch_scope,c.launch_offered_at AS offered,
        coalesce(c.launch_thread_id,c.launch_scope->>'threadId') AS thread_id,
        NULL::jsonb AS targets, NULL::uuid AS issuer_team, c.command_id
      FROM executor_t3_command_receipts c WHERE c.state <> 'rejected' AND c.launch_offered_at IS NOT NULL
      UNION ALL
      SELECT c.executor_id,c.environment_id,NULL::jsonb,
        greatest(c.created_at,d.created_at,g.created_at) AT TIME ZONE 'UTC',
        g.payload #>> '{binding,threadId}',g.payload->'targets',issuer.team_id,c.command_id
      FROM executor_t3_command_receipts c
      JOIN executor_t3_execution_inspections i ON i.executor_id=c.executor_id AND i.environment_id=c.environment_id
        AND i.challenge->>'commandId'=c.command_id
      JOIN executor_t3_execution_issuers issuer ON issuer.id=i.issuer_id
      LEFT JOIN executor_t3_execution_graphs g ON g.inspection_id=i.id
        AND g.payload #>> '{binding,commandId}'=c.command_id
      LEFT JOIN executor_t3_deliveries d ON d.executor_id=c.executor_id AND d.environment_id=c.environment_id
        AND d.command_id=c.command_id AND d.correlation_id=i.correlation_id
      WHERE c.launch_scope IS NULL AND c.state <> 'rejected'
        -- Cancellation can make the command unknown even for an unoffered attempt.
        -- Use per-delivery evidence. Legacy expired + unknown remains ambiguous.
        AND (d.state IN ('offered','received','unknown')
          OR d.state='expired' AND NOT d.expired_unoffered AND c.state <> 'prepared'
          OR d.state IS NULL AND (g.id IS NOT NULL OR c.state <> 'prepared'))
    )
    SELECT 1 AS found FROM attempts a JOIN executors x ON x.id=a.executor_id
    LEFT JOIN executor_t3_session_sources s ON s.executor_id=a.executor_id AND s.environment_id=a.environment_id
      AND s.thread_id=a.thread_id
    LEFT JOIN executor_host_sessions h ON h.executor_id=a.executor_id AND h.session_id=s.session_id
    LEFT JOIN LATERAL (
      SELECT array_agg(ref) AS ids FROM (
        SELECT target->>'id' AS ref FROM jsonb_array_elements(a.targets) target WHERE target->>'kind'='project'
        UNION SELECT s.project_ref
      ) refs
    ) selection ON true
    WHERE (a.executor_id=${machineId}::uuid OR a.environment_id=${environmentId}
      OR EXISTS (SELECT 1 FROM dev_environments e WHERE e.machine_id=${machineId}::uuid
        AND lower(a.environment_id) IN (e.id::text,e.instance_id::text))
      OR x.project_id=ANY(${projects}::uuid[])
      OR a.launch_scope->'projectIds' ?| ${projects}::text[]
      OR a.launch_scope->'repositories' ? ${row.host.toLowerCase() + '/' + row.repositoryId}
      OR a.launch_scope->>'binding' IS NULL AND x.organization_id=${organizationId}::uuid
        AND coalesce(a.launch_scope->>'teamId',a.issuer_team::text,x.pairing_team_id::text)=${teamId}
      OR a.launch_scope IS NULL AND (
        selection.ids && ${projects}::text[]
        OR EXISTS (SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(policies)}::jsonb)
          p(machine text,environment text,project text) WHERE p.machine=a.executor_id::text
            AND p.environment=a.environment_id AND p.project=ANY(selection.ids))
        OR EXISTS (SELECT 1 FROM project_setup_references r WHERE r.project_id=ANY(${projects}::uuid[])
          AND r.t3_project_id=ANY(selection.ids) AND (r.computer_id=a.executor_id
            OR r.environment_id::text=a.environment_id OR r.team_id=a.issuer_team))
        OR EXISTS (SELECT 1 FROM dev_thread_links l WHERE l.project_id=ANY(${projects}::uuid[])
          AND (l.thread_id=a.thread_id OR l.remote_project_id=ANY(selection.ids))
          AND (l.team_id=a.issuer_team OR l.environment_id::text=a.environment_id OR EXISTS (
            SELECT 1 FROM dev_environments e WHERE e.id=l.environment_id AND e.machine_id=a.executor_id)))))
      AND (h.status IS DISTINCT FROM 'closed' OR h.closed_at IS NULL OR (h.closed_at AT TIME ZONE 'UTC') < a.offered
        OR EXISTS (SELECT 1 FROM executor_t3_relays r WHERE r.executor_id=a.executor_id
          AND r.environment_id=a.environment_id AND r.command_id=a.command_id
          AND r.state IN ('offered','responding') AND NOT r.final AND r.expires_at > now() AT TIME ZONE 'UTC'))
    LIMIT 1`
  return !!running
}
