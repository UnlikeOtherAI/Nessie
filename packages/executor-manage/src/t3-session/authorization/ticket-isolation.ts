import { isDeepStrictEqual } from 'node:util'
import { readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { resolveExecutorLocalTeam } from '../../folder-sync-authority.js'
import { readTicketWorkspaces } from '../../ticket-workspace-policy.js'
import type { T3OperationAdmission } from './operation-admission.js'
import type { ExecutorT3Target } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import { T3EnvironmentError } from './errors.js'

type Route = { executorId: string; environmentId: string; commandId?: string; input?: unknown }
const deny = (): never => { throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED') }

export function admittedLaunchScope(tx: T3CredentialDb, admission: T3OperationAdmission) {
  const parent = admission.initiation && 'launchOrigin' in admission.initiation
    ? admission.initiation.launchOrigin?.parentRunId : undefined
  return requireUnisolatedLaunch(tx, admission.request, admission.targets, parent, undefined,
    admission.actor.tenant.teamId)
}

// Original T3 project and environment IDs are opaque. Resolve them against the retained
// mappings, including historical links. Aliases can narrow authority, never establish it.
// Share the enrollment fence until the enqueue/offer transaction commits.
export async function requireUnisolatedLaunch(tx: T3CredentialDb, route: Route,
  targets: readonly ExecutorT3Target[], parentRunId?: string, command?: unknown, selectedTeam?: string | null) {
  const { executorId, environmentId } = route
  command ??= route.input
  const projects = targets.filter(t => t.kind === 'project').map(t => t.id)
  if (command && typeof command === 'object' && 'projectId' in command && typeof command.projectId === 'string') {
    projects.push(command.projectId)
  }
  const threads = targets.filter(t => t.kind === 'thread').map(t => t.id)
  await tx.$executeRaw`LOCK TABLE dev_ticket_isolations IN SHARE MODE`
  if (!selectedTeam) {
    const executor = await tx.executor.findUnique({ where: { id: executorId },
      select: { organizationId: true, pairingTeamId: true } })
    if (!executor) return deny()
    selectedTeam = (await resolveExecutorLocalTeam(tx, executor))?.id
  }
  if (threads.length) {
    const sources = await tx.executorT3SessionSource.findMany({ where: { executorId, environmentId,
      threadId: { in: threads } }, select: { projectRef: true } })
    for (const source of sources) if (source.projectRef) projects.push(source.projectRef)
  }
  const selected = (await readTicketWorkspaces()).filter(p => p.machineId === executorId
    && (p.t3EnvironmentId ?? p.environmentId) === environmentId && projects.includes(p.t3ProjectId))
  // Mapped projects participate in the same negative checks as every other alias.
  // Only the active, verified webhook below can positively establish the binding.
  const mapped = selected.map(p => p.projectId)
  const [facts] = await tx.$queryRaw<{ blocked: boolean; organizationId: string; restricted: boolean
    teamId: string | null; projectIds: string[]; repositories: string[] }[]>`
    WITH route AS (
      SELECT e.executor_id, e.environment_id, x.project_id, x.organization_id,
        ${selectedTeam ?? null}::uuid AS team_id
      FROM executor_t3_environments e JOIN executors x ON x.id=e.executor_id
      WHERE e.executor_id=${executorId}::uuid AND e.environment_id=${environmentId}
    ), refs AS (
      SELECT unnest(${projects}::text[]) AS ref
    ), linked AS (
      SELECT l.id,l.project_id,l.environment_id FROM dev_thread_links l
      LEFT JOIN dev_environments e ON e.id=l.environment_id CROSS JOIN route r
      WHERE (l.remote_project_id IN (SELECT ref FROM refs) OR l.thread_id=ANY(${threads}::text[]))
        AND (e.machine_id=r.executor_id OR lower(r.environment_id) IN (e.id::text,e.instance_id::text)
          OR l.organization_id=r.organization_id AND l.team_id=r.team_id)
    ), setup AS (
      SELECT p.project_id,p.environment_id,p.computer_id FROM project_setup_references p
      LEFT JOIN dev_environments e ON e.id=p.environment_id CROSS JOIN route r
      WHERE p.t3_project_id IN (SELECT ref FROM refs) AND (p.computer_id=r.executor_id OR e.machine_id=r.executor_id
        OR lower(r.environment_id) IN (p.environment_id::text,e.instance_id::text)
        OR p.organization_id=r.organization_id AND p.team_id=r.team_id)
    ), environments AS (
      SELECT id,machine_id FROM dev_environments
      WHERE id::text=lower(${environmentId}) OR instance_id::text=lower(${environmentId})
        OR id IN (SELECT environment_id FROM linked UNION SELECT environment_id FROM setup)
    ), writers AS (
      SELECT w.machine_id,w.project_id,w.intent FROM dev_ticket_writers w
      LEFT JOIN dev_environments e ON e.id::text=w.intent->>'environmentId' CROSS JOIN route r
      WHERE w.id IN (SELECT id FROM linked) OR w.intent->>'t3ProjectId' IN (SELECT ref FROM refs)
        AND (w.machine_id=r.executor_id OR e.machine_id=r.executor_id
          OR lower(r.environment_id) IN (w.intent->>'environmentId',e.instance_id::text)
          OR w.organization_id=r.organization_id AND w.team_id=r.team_id)
    ), resolved_projects AS (
      SELECT unnest(${mapped}::uuid[]) AS project_id UNION SELECT project_id FROM writers UNION
      SELECT project_id FROM route UNION SELECT project_id FROM linked UNION SELECT project_id FROM setup
      UNION SELECT p.id FROM projects p JOIN refs ON lower(refs.ref)=p.id::text
      UNION SELECT w.project_id FROM runs r JOIN agent_ticket_work w ON w.id=r.ticket_work_id
        WHERE r.id=${parentRunId ?? null}::uuid
      UNION SELECT c.project_id FROM runs r JOIN threads t ON t.id=r.thread_id JOIN channels c ON c.id=t.channel_id
        WHERE r.id=${parentRunId ?? null}::uuid
    )
    SELECT r.organization_id AS "organizationId",
      ARRAY(SELECT DISTINCT project_id::text FROM resolved_projects
        WHERE project_id IS NOT NULL ORDER BY 1) AS "projectIds",
      ARRAY(SELECT DISTINCT lower(t.config #>> '{repositorySource,host}') || '/' ||
          (t.config #>> '{repositorySource,repositoryId}') FROM agent_triggers t
        WHERE t.scope_project_id IN (SELECT project_id FROM resolved_projects)
          AND t.config #>> '{repositorySource,repositoryId}' IS NOT NULL
          AND t.config #>> '{repositorySource,host}' IS NOT NULL
        UNION SELECT lower(intent #>> '{repository,host}') || '/' || (intent #>> '{repository,repositoryId}')
          FROM writers WHERE intent #>> '{repository,host}' IS NOT NULL
            AND intent #>> '{repository,repositoryId}' IS NOT NULL ORDER BY 1) AS repositories,
      r.team_id AS "teamId",
      EXISTS (SELECT 1 FROM dev_ticket_isolations WHERE organization_id=r.organization_id
        AND team_id=r.team_id) AS restricted,
      EXISTS (
      SELECT 1 FROM dev_ticket_isolations i WHERE i.machine_id=${executorId}::uuid
        OR i.environment_id::text=lower(${environmentId})
        OR i.machine_id IN (SELECT machine_id FROM environments UNION SELECT computer_id FROM setup)
        OR i.environment_id IN (SELECT id FROM environments)
        OR i.project_id IN (SELECT project_id FROM resolved_projects)
        OR EXISTS (SELECT 1 FROM agent_triggers t WHERE t.scope_project_id IN (SELECT project_id FROM resolved_projects)
          AND lower(t.config #>> '{repositorySource,host}')=lower(i.host)
          AND t.config #>> '{repositorySource,repositoryId}'=i.repository_id)
        OR EXISTS (SELECT 1 FROM writers w WHERE (w.machine_id=i.machine_id OR w.project_id=i.project_id
            OR w.intent->>'environmentId'=i.environment_id::text
            OR lower(w.intent #>> '{repository,host}')=lower(i.host)
              AND w.intent #>> '{repository,repositoryId}'=i.repository_id))) AS blocked FROM route r`
  if (!facts || facts.blocked) return deny()

  // The operator's exact route, independently checked against the project's verified forge
  // source, is the positive binding. A slug, a T3 label or a caller-supplied path cannot be one.
  const matches = selected.filter(p => projects.every(id => id === p.t3ProjectId))
  const policy = matches.length === 1 ? matches[0] : undefined
  const threadsSelected = targets.filter(t => t.kind === 'thread')
  const threadId = threadsSelected.length === 1 ? threadsSelected[0]!.id : null
  const projectsSeen = new Set(facts.projectIds)
  const repositories = new Set(facts.repositories)
  let binding: { revision: string; projectId: string; host: string; repositoryId: string } | null = null
  if (policy) {
    const { organizationId, teamId, projectId, revision, repository } = policy
    const { host, repositoryId } = repository
    if (organizationId !== facts.organizationId || teamId !== facts.teamId
      || targets.some(t => t.kind === 'workspace')
      || !await tx.devEnvironment.count({ where: { id: policy.environmentId, organizationId, teamId,
        machineId: executorId, instanceId: { not: null } } })) return deny()
    const triggers = await tx.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId,
      targetChannel: { organizationId, projectId }, enabled: true, status: 'active', retiredAt: null },
    select: { config: true } })
    if (!triggers.some(({ config }) => {
      const source = readRepositorySource(config)
      return source && !source.testing && repositoryVerified(source) && source.projectId === projectId
        && source.teamId === teamId && source.host === host && source.repositoryId === repositoryId
        && source.repository === repository.repository && source.provider === repository.provider
    })) return deny()
    if (await tx.devTicketIsolation.count({ where: { environmentId: policy.environmentId } })) return deny()
    if (threadsSelected.some(t => t.scope === 'existing')) {
      const original = threadId && await tx.executorT3SessionSource.findFirst({ where: { executorId, environmentId,
        threadId }, select: { projectRef: true } })
      if (!original || original.projectRef !== policy.t3ProjectId) return deny()
    }
    projectsSeen.add(projectId)
    repositories.add(host.toLowerCase() + '/' + repositoryId)
    binding = { revision, projectId, host, repositoryId }
  } else if (facts.restricted || selected.length) return deny()
  const scope = { organizationId: facts.organizationId, teamId: facts.teamId, projectIds: [...projectsSeen].sort(),
    repositories: [...repositories].sort(), binding, threadId }
  if (route.commandId) {
    const saved = await tx.executorT3CommandReceipt.findUnique({ where: { executorId_environmentId_commandId: {
      executorId, environmentId, commandId: route.commandId } }, select: { launchScope: true,
        state: true, launchOfferedAt: true, deliveries: { select: { state: true } } } })
    if (saved?.launchScope === null) {
      // Only a prepared command with positive unoffered delivery evidence may acquire
      // today's scope. Never reinterpret an ambiguous or previously executed launch.
      if (saved.state !== 'prepared' || saved.launchOfferedAt || !saved.deliveries.length
        || saved.deliveries.some(d => d.state !== 'prepared')) return deny()
    } else if (saved && !isDeepStrictEqual(saved.launchScope, scope)) return deny()
  }
  return scope
}

// Re-offers must retain the first offer instant and the accepted graph's actual thread,
// including when the engine assigned it after the original selection was admitted.
export async function recordLaunchOffer(tx: T3CredentialDb,
  key: { executorId: string; environmentId: string; commandId: string }, threadId: string,
  scope: Awaited<ReturnType<typeof requireUnisolatedLaunch>>) {
  const changed = await tx.$executeRaw`UPDATE executor_t3_command_receipts
    SET launch_offered_at=coalesce(launch_offered_at,clock_timestamp()), launch_thread_id=${threadId},
      launch_scope=coalesce(launch_scope,${JSON.stringify(scope)}::jsonb)
    WHERE executor_id=${key.executorId}::uuid AND environment_id=${key.environmentId} AND command_id=${key.commandId}
      AND (launch_thread_id IS NULL OR launch_thread_id=${threadId})
      AND (launch_scope IS NOT NULL OR (state='prepared' AND launch_offered_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM executor_t3_deliveries d WHERE d.executor_id=${key.executorId}::uuid
          AND d.environment_id=${key.environmentId} AND d.command_id=${key.commandId} AND d.state<>'prepared')))`
  if (changed !== 1) deny()
}
