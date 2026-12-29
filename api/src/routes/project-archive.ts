import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { canModifyProject, mapProjectRecord, projectCountsInclude } from '@nessie/team-admin'
import { isAdminActor, parseProjectId } from '@nessie/schemas'
import { publishDirectoryChange } from '../realtime/publish-invalidation.js'
import { projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { ensureProjectDocumentsSpaceInTransaction } from '@nessie/knowledge'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

/** Archive changes availability for writing, never the project's audience. */
export const registerProjectArchiveRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  for (const action of ['archive', 'restore'] as const) {
    app.post(`/api/v1/tasks/projects/:projectId/${action}`, async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor) return reply
      const { projectId } = routeParams(request.params, 'projectId')
      // Restoration uses the same membership entitlement as archiving, without
      // the ordinary write check that intentionally refuses archived projects.
      const viewer = { organizationId: actor.tenant.organizationId,
        teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
        isOrganizationAdmin: isAdminActor(actor) }
      if (!await canModifyProject(deps.prisma, viewer, projectId, { includeArchived: true })) {
        sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
        return reply
      }
      const project = await deps.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`
        const current = await tx.project.findFirstOrThrow({ where: { id: projectId,
          organizationId: actor.tenant.organizationId, deletedAt: null, channelRoot: false,
          AND: [projectInTeamWhere(viewer.teamId, viewer.userId)] } })
        if (action === 'archive' && !current.archivedAt) {
          await ensureProjectDocumentsSpaceInTransaction(tx, { organizationId: actor.tenant.organizationId,
            projectId, actorId: actor.actor.actorId })
          // Keep each latest dataset current until its archive reference commits,
          // so a concurrent refresh/prune cannot retire its bytes in between.
          await tx.$queryRaw`
            SELECT s.id FROM dashboard_data_sources s WHERE EXISTS (
              SELECT 1 FROM dashboard_widgets w JOIN dashboards d ON d.id = w.dashboard_id
              WHERE w.source_id = s.id AND d.project_id = ${projectId}::uuid
            ) ORDER BY s.id FOR UPDATE`
          // Sources belong to the team and can serve other projects. Freeze each
          // widget's exact dataset rather than disabling a shared source.
          await tx.$executeRaw`
            UPDATE dashboard_widgets AS w SET archived_project_dataset_id = s.latest_dataset_id,
              archived_project_source = jsonb_build_object(
                'outputColumns', s.output_columns, 'lastValidatedAt', s.last_validated_at AT TIME ZONE 'UTC',
                'lastErrorCode', s.last_error_code, 'refreshMode', s.refresh_mode,
                'intervalMinutes', s.interval_minutes, 'kind', s.kind)
            FROM dashboards AS d, dashboard_data_sources AS s
            WHERE w.dashboard_id = d.id AND w.source_id = s.id AND d.project_id = ${projectId}::uuid`
        }
        const updated = await tx.project.update({ where: { id: projectId },
          data: { archivedAt: action === 'archive' ? current.archivedAt ?? new Date() : null },
          include: projectCountsInclude })
        if (action === 'restore') {
          await tx.dashboardWidget.updateMany({ where: { dashboard: { projectId } },
            data: { archivedProjectDatasetId: null } })
        }
        return mapProjectRecord(updated, { viewerCanManageArchive: true })
      })
      await emitAuditEvent(deps.prisma, { actorContext: actor, action: `project.${action === 'archive' ? 'archived' : 'restored'}`,
        resourceType: 'project', resourceId: projectId, outcome: 'success' })
      publishDirectoryChange(deps.realtimeHub, actor, { kind: 'project', id: parseProjectId(projectId) })
      return createApiResponse(project)
    })
  }
}
