import {
  createDashboardMembership, DashboardAccessError, DashboardServiceError, listDashboardsForActor, loadWidgetProjection,
  resolveDashboardActor,
} from '@nessie/dashboard'
import { listAccessibleProjectIds, selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, TeamCalendarWeekSchema, type ConfigurableTeamSection } from '@nessie/schemas'
import { z } from 'zod'

import type { McpToolContext, McpToolDefinition } from '../../mcp/tool-context.js'
import { listApprovalRequests } from '../approvals.js'
import { createDashboardDatasetLoader } from '../dashboard-runtime.js'
import { searchTasksForUser } from '../tasks.js'

/**
 * What the app shows and no paired program may read as a tool: a dashboard's
 * figures and the approvals waiting for this person. They are the functions the
 * app's own pages call, in the shape of a tool so a widget reads every source
 * one way.
 */

const dashboardContext = async ({ prisma, actorContext }: McpToolContext) => {
  const { organizationId, teamId } = actorContext.tenant
  const actor = await resolveDashboardActor(prisma, {
    organizationId, userId: actorContext.actor.actorId, sourceActor: actorContext, teamId,
  })
  return actor ? {
    prisma, actor,
    membership: createDashboardMembership(prisma, { authority: { sourceActor: actorContext, teamId: teamId ?? null } }),
  } : null
}

const NO_ACCESS = { status: 404, code: 'NOT_FOUND', error: 'That dashboard is not available to this person.' }

const dashboards: McpToolDefinition = {
  name: 'dashboards_list', title: 'List dashboards', effect: 'read', inputSchema: {},
  description: 'The dashboards this person can open, each with its widgets: id, title and kind.',
  run: async (context) => {
    const viewer = await dashboardContext(context)
    if (!viewer) return NO_ACCESS
    const found = (await listDashboardsForActor(viewer)).slice(0, 40)
    const widgets = await context.prisma.dashboardWidget.findMany({
      where: { organizationId: viewer.actor.organizationId, dashboardId: { in: found.map(({ id }) => id) } },
      select: { id: true, dashboardId: true, kind: true, spec: true },
    })
    return { dashboards: found.map(({ id, title, projectId }) => ({
      id, title, projectId, path: `/projects/${projectId}/dashboards/${id}`,
      widgets: widgets.filter(widget => widget.dashboardId === id).map(widget => ({
        id: widget.id, kind: widget.kind, title: (widget.spec as { title?: unknown } | null)?.title ?? null,
      })),
    })) }
  },
}

const dashboardWidget: McpToolDefinition = {
  name: 'dashboard_widget_data', title: 'Read a dashboard widget', effect: 'read',
  inputSchema: { widgetId: z.string().uuid() },
  description: 'One dashboard widget as it stands: its definition and its latest rows. Ids come from dashboards_list.',
  run: async (context, input) => {
    const viewer = await dashboardContext(context)
    if (!viewer || !context.fileService) return NO_ACCESS
    try {
      return await loadWidgetProjection(viewer, {
        widgetId: String(input.widgetId),
        loadDataset: createDashboardDatasetLoader(context.fileService, viewer.actor.organizationId),
      }, { compact: true })
    } catch (error) {
      if (error instanceof DashboardAccessError || error instanceof DashboardServiceError) return NO_ACCESS
      throw error
    }
  },
}

const approvals: McpToolDefinition = {
  name: 'approvals_waiting', title: 'List approvals that wait', effect: 'read', inputSchema: {},
  description: 'Approval requests still waiting that this person can see: the reason in words, the action, the agent’s id '
    + 'and until when. Its page is /alerts.',
  run: async ({ prisma, actorContext }) => {
    const { data, meta } = await listApprovalRequests(prisma, actorContext, { status: 'pending', limit: 25 })
    return { total: meta.total, approvals: data.map(({ id, action, reason, agentId, createdAt, expiresAt }) =>
      ({ id, action, reason, agentId, createdAt, expiresAt })) }
  },
}

const agenda: McpToolDefinition = {
  name: 'my_agenda', title: 'List this person’s own events', effect: 'read',
  inputSchema: { from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) },
  description: 'This person’s own events between two instants, soonest first: start and end (ISO instants, or dates '
    + 'when allDay), title, location, online, guestCount and a path. Free time and time off are left out. Use '
    + '{{now}} or {{dayStart}} as from and {{dayStart+1}} as to for the rest of today, at most 31 days. `calendar` says '
    + 'whether a calendar is connected.',
  run: async (context, input) => {
    if (!context.calendar) return { error: 'The calendar is not available here.' }
    const outcome = await context.calendar.week(context.actorContext, {
      from: String(input.from), to: String(input.to), people: [context.actorContext.actor.actorId],
    })
    if (!outcome.ok) return { error: outcome.message }
    const { people, mine } = TeamCalendarWeekSchema.parse(outcome.week)
    const own = people.find(person => person.self)
    const connected = (own?.events ?? []).filter(event => !event.free)
    const listed = new Set(connected.flatMap(event => event.eventId ? [event.eventId] : []))
    const events = [
      ...connected.map(({ start, end, allDay, title, location, online, guests, moreGuests, eventId }) => ({
        start, end, allDay, title: title ?? null, location: location ?? null, online: online ?? false,
        guestCount: (guests?.length ?? 0) + (moreGuests ?? 0),
        path: eventId ? `/calendar/events/${eventId}` : '/calendar',
      })),
      ...mine.filter(event => !event.draft && !listed.has(event.id)).map(event => ({
        start: event.start, end: event.end, allDay: event.allDay, title: event.title,
        location: event.place?.name ?? event.location ?? null, online: false, guestCount: event.attendees.length,
        path: `/calendar/events/${event.id}`,
      })),
    ].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    return { calendar: own?.calendar ?? 'not_connected', events }
  },
}

const OPEN_STATUSES = ['in_progress', 'review', 'assigned', 'inbox', 'awaiting_approval'] as const

const tickets: McpToolDefinition = {
  name: 'my_tickets', title: 'List this person’s open tickets', effect: 'read', inputSchema: {},
  description: 'The open tickets assigned to this person in every project they can open, the earliest due date first '
    + 'and then those without one: key, title, status, priority, dueDate, overdue and a path.',
  run: async (context) => {
    const { actorContext, cursorSecret, prisma } = context
    const teamId = selectedTeamIdOf(actorContext.tenant)
    if (!cursorSecret) return { error: 'Tickets are not available here.' }
    const { organizationId } = actorContext.tenant
    const userId = actorContext.actor.actorId
    const isOrganizationAdmin = isAdminActor(actorContext)
    const accessibleProjectIds = await listAccessibleProjectIds(prisma, {
      isOrganizationAdmin, organizationId, teamId, userId,
    })
    const pages = await Promise.all(OPEN_STATUSES.map(status => searchTasksForUser(prisma, organizationId,
      { assigneeUserId: userId, status, limit: 50 }, { accessibleProjectIds, isOrganizationAdmin }, cursorSecret, userId,
      actorContext.actionContext.uoaIdentity, teamId, context.personDisplays, context.holderId)))
    const due = (value: string | null | undefined) => value ? Date.parse(value) : Number.POSITIVE_INFINITY
    const open = pages.flatMap(page => page.data).map(task => ({
      id: task.id, key: task.key ?? null, title: task.title, status: task.status, priority: task.priority,
      // A due date is a day, not the instant it begins somewhere.
      dueDate: task.dueDate ? new Date(task.dueDate).toISOString().slice(0, 10) : null, overdue: due(task.dueDate) < Date.now(),
      path: task.projectId ? `/projects/${task.projectId}/board?task=${task.id}` : '/projects',
    })).sort((a, b) => due(a.dueDate) === due(b.dueDate) ? 0 : due(a.dueDate) - due(b.dueDate))
    return { tickets: open, overdue: open.filter(task => task.overdue).length }
  },
}

export const homeWidgetOwnSources: readonly { access: ConfigurableTeamSection | null; tool: McpToolDefinition }[] = [
  { access: 'comms', tool: agenda },
  { access: 'projects', tool: tickets },
  { access: null, tool: approvals },
  { access: 'projects', tool: dashboards },
  { access: 'projects', tool: dashboardWidget },
]
