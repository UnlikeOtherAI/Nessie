import type { ExecutorT3Target } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import { T3EnvironmentError } from './errors.js'

type Route = { executorId: string; environmentId: string }

// Original T3 project and environment IDs are opaque. Resolve them against the retained
// mappings, including historical links. Aliases can narrow authority, never establish it.
// Share the enrollment fence until the enqueue/offer transaction commits.
export async function requireUnisolatedLaunch(tx: T3CredentialDb, route: Route,
  targets: readonly ExecutorT3Target[], parentRunId?: string, command?: unknown) {
  const { executorId, environmentId } = route
  const projects = targets.filter(t => t.kind === 'project').map(t => t.id)
  if (command && typeof command === 'object' && 'projectId' in command && typeof command.projectId === 'string') {
    projects.push(command.projectId)
  }
  const threads = targets.filter(t => t.kind === 'thread').map(t => t.id)
  await tx.$executeRaw`LOCK TABLE dev_ticket_isolations IN SHARE MODE`
  const [denied] = await tx.$queryRaw<{ blocked: boolean }[]>`
    WITH route AS (
      SELECT e.executor_id, e.environment_id, x.project_id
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
    ), resolved_projects AS (
      SELECT project_id FROM route UNION SELECT project_id FROM linked UNION SELECT project_id FROM setup
      UNION SELECT p.id FROM projects p JOIN refs ON lower(refs.ref)=p.id::text
      UNION SELECT w.project_id FROM runs r JOIN agent_ticket_work w ON w.id=r.ticket_work_id
        WHERE r.id=${parentRunId ?? null}::uuid
      UNION SELECT c.project_id FROM runs r JOIN threads t ON t.id=r.thread_id JOIN channels c ON c.id=t.channel_id
        WHERE r.id=${parentRunId ?? null}::uuid
    )
    SELECT true AS blocked WHERE NOT EXISTS (SELECT 1 FROM route) OR EXISTS (
      SELECT 1 FROM dev_ticket_isolations i WHERE i.machine_id=${executorId}::uuid
        OR i.environment_id::text=lower(${environmentId})
        OR i.machine_id IN (SELECT machine_id FROM environments UNION SELECT computer_id FROM setup)
        OR i.environment_id IN (SELECT id FROM environments)
        OR i.project_id IN (SELECT project_id FROM resolved_projects)
        OR EXISTS (SELECT 1 FROM agent_triggers t WHERE t.scope_project_id IN (SELECT project_id FROM resolved_projects)
          AND lower(t.config #>> '{repositorySource,host}')=lower(i.host)
          AND t.config #>> '{repositorySource,repositoryId}'=i.repository_id)
        OR EXISTS (SELECT 1 FROM dev_ticket_writers w WHERE
          (w.id IN (SELECT id FROM linked) OR w.intent->>'t3ProjectId' IN (SELECT ref FROM refs))
          AND (w.machine_id=i.machine_id OR w.project_id=i.project_id
            OR w.intent->>'environmentId'=i.environment_id::text
            OR lower(w.intent #>> '{repository,host}')=lower(i.host)
              AND w.intent #>> '{repository,repositoryId}'=i.repository_id)))`
  if (denied) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
}
