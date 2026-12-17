import { isDeepStrictEqual } from 'node:util'
import { readRepositorySource, repositoryVerified } from '@nessie/schemas'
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
  return requireUnisolatedLaunch(tx, admission.request, admission.targets, parent)
}

// Original T3 project and environment IDs are opaque. Resolve them against the retained
// mappings, including historical links. Aliases can narrow authority, never establish it.
// Share the enrollment fence until the enqueue/offer transaction commits.
export async function requireUnisolatedLaunch(tx: T3CredentialDb, route: Route,
  targets: readonly ExecutorT3Target[], parentRunId?: string, command?: unknown) {
  const { executorId, environmentId } = route
  command ??= route.input
  const projects = targets.filter(t => t.kind === 'project').map(t => t.id)
  if (command && typeof command === 'object' && 'projectId' in command && typeof command.projectId === 'string') {
    projects.push(command.projectId)
  }
  const threads = targets.filter(t => t.kind === 'thread').map(t => t.id)
  await tx.$executeRaw`LOCK TABLE dev_ticket_isolations IN SHARE MODE`
  const [facts] = await tx.$queryRaw<{ blocked: boolean; organizationId: string; restricted: boolean
    registered: boolean; projectIds: string[]; repositories: string[] }[]>`
    WITH route AS (
      SELECT e.executor_id, e.environment_id, x.project_id, x.organization_id
      FROM executor_t3_environments e JOIN executors x ON x.id=e.executor_id
      WHERE e.executor_id=${executorId}::uuid AND e.environment_id=${environmentId}
    ), refs AS (
      SELECT unnest(${projects}::text[]) AS ref
      UNION SELECT s.project_ref FROM executor_t3_session_sources s JOIN route r USING(executor_id,environment_id)
        WHERE s.thread_id=ANY(${threads}::text[])
    ), linked AS (
      SELECT l.id,l.project_id,l.environment_id FROM dev_thread_links l
      WHERE l.remote_project_id IN (SELECT ref FROM refs) OR l.thread_id=ANY(${threads}::text[])
    ), setup AS (
      SELECT project_id,environment_id,computer_id FROM project_setup_references
      WHERE t3_project_id IN (SELECT ref FROM refs)
    ), environments AS (
      SELECT id,machine_id FROM dev_environments
      WHERE id::text=lower(${environmentId}) OR instance_id::text=lower(${environmentId})
        OR id IN (SELECT environment_id FROM linked UNION SELECT environment_id FROM setup)
    ), writers AS (
      SELECT machine_id, project_id, intent FROM dev_ticket_writers
      WHERE id IN (SELECT id FROM linked) OR intent->>'t3ProjectId' IN (SELECT ref FROM refs)
    ), resolved_projects AS (
      SELECT project_id FROM writers UNION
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
      EXISTS (SELECT 1 FROM dev_ticket_isolations WHERE organization_id=r.organization_id) AS restricted,
      EXISTS (SELECT 1 FROM dev_ticket_isolations) AND (
        r.project_id IS NOT NULL OR EXISTS (SELECT 1 FROM executor_t3_session_sources s
          WHERE s.executor_id=r.executor_id)
        OR EXISTS (SELECT 1 FROM dev_environments e WHERE e.machine_id=r.executor_id)
        OR EXISTS (SELECT 1 FROM setup) OR EXISTS (SELECT 1 FROM linked)
        OR EXISTS (SELECT 1 FROM writers)) AS registered,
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
  const policies = (await readTicketWorkspaces()).filter(p => p.machineId === executorId)
  const matches = policies.filter(p => (p.t3EnvironmentId ?? p.environmentId) === environmentId
    && projects.length && projects.every(id => id === p.t3ProjectId))
  const policy = matches.length === 1 ? matches[0] : undefined
  const threadsSelected = targets.filter(t => t.kind === 'thread')
  const threadId = threadsSelected.length === 1 ? threadsSelected[0]!.id : null
  const projectsSeen = new Set(facts.projectIds)
  const repositories = new Set(facts.repositories)
  let binding: { revision: string; projectId: string; host: string; repositoryId: string } | null = null
  if (policy) {
    const { organizationId, teamId, projectId, revision, repository } = policy
    const { host, repositoryId } = repository
    if (organizationId !== facts.organizationId || targets.some(t => t.kind === 'workspace')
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
    if (await tx.devTicketIsolation.count({ where: { OR: [{ projectId }, { environmentId: policy.environmentId },
      { host: { equals: host, mode: 'insensitive' }, repositoryId }] } })) return deny()
    if (threadsSelected.some(t => t.scope === 'existing')) {
      const original = threadId && await tx.executorT3SessionSource.findFirst({ where: { executorId, environmentId,
        threadId }, select: { projectRef: true } })
      if (!original || original.projectRef !== policy.t3ProjectId) return deny()
    }
    projectsSeen.add(projectId)
    repositories.add(host.toLowerCase() + '/' + repositoryId)
    binding = { revision, projectId, host, repositoryId }
  } else if (facts.restricted || facts.registered || policies.length) return deny()
  const scope = { organizationId: facts.organizationId, projectIds: [...projectsSeen].sort(),
    repositories: [...repositories].sort(), binding, threadId }
  if (route.commandId) {
    const saved = await tx.executorT3CommandReceipt.findUnique({ where: { executorId_environmentId_commandId: {
      executorId, environmentId, commandId: route.commandId } }, select: { launchScope: true } })
    if (saved && !isDeepStrictEqual(saved.launchScope, scope)) return deny()
  }
  return scope
}
