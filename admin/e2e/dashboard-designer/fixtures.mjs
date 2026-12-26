import {
  AgentRecordSchema, DashboardPresentationSchema, ThemeSettingsSchema, WidgetDefinitionSchema,
} from '@nessie/schemas'
import { channels, createReadCacheFixtures, ids as sharedIds } from '../read-cache/fixtures.mjs'

const uuid = (n) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`
export const ids = {
  ...sharedIds, dashboard: uuid(1), channel: uuid(2), thread: uuid(3), agent: uuid(4), source: uuid(5), root: uuid(40),
}
export const dashboardPath = `/projects/${ids.project}/dashboards/${ids.dashboard}`
const timestamp = '2026-10-02T09:00:00.000Z'

/** Real SPA and realtime transport; deterministic HTTP data makes layouts and revisions reproducible. */
export const createDashboardFixture = ({
  tableState, tableLinks = false, workspaceChannel = false, personalAssistant = false, embedTable = false,
  design, theme,
} = {}) => {
  const fallback = createReadCacheFixtures({ navigationStyle: 'classic' })
  const sockets = new Set()
  const messages = [
    { id: uuid(40), threadId: ids.thread, role: 'user', userId: ids.user, agentId: null,
      content: 'Track our weekly deliveries here.', createdAt: timestamp, reactions: [], rootMessageId: null },
    { id: uuid(41), threadId: ids.thread, role: 'assistant', agentId: ids.agent, userId: null,
      content: 'The delivery overview is ready. We can update it together here.', createdAt: timestamp,
      ...(embedTable ? { metadata: { dashboardEmbeds: [{ embedId: uuid(90) }] } } : {}),
      reactions: [], rootMessageId: null },
  ]
  const channel = { ...channels[0], id: ids.channel, defaultThreadId: ids.thread,
    dashboardId: workspaceChannel ? null : ids.dashboard,
    label: personalAssistant ? 'Personal Assistant' : 'Delivery dashboard',
    ...(personalAssistant ? { type: 'dm', visibility: 'private', systemChannelType: 'personal_assistant', dmUserId: null } : {}),
    viewerCanManage: false, viewerCanManageAgents: false, viewerCanPost: true }
  const agent = AgentRecordSchema.parse({ id: ids.agent, name: 'Dashboard Designer', role: 'Dashboard authoring', status: 'idle',
    visibility: 'team', systemManaged: true, systemSlug: 'dashboard-designer', agentKind: 'shared',
    surfacePolicy: 'shared', lastActivityAt: timestamp, todosEnabled: false, browserEnabled: true,
    createdAt: timestamp, updatedAt: timestamp, channelIds: [] })
  // A drawn design (visual-designs.mjs) supplies every widget, its data and its place.
  const designed = design ? design.widgets.map((entry, index) => ({
    entry, id: uuid(10 + index),
    spec: WidgetDefinitionSchema.parse({ schemaVersion: 1, sourceId: ids.source, ...entry.spec }),
  })) : null
  const designedLayout = designed ? {
    lg: designed.map(({ id, entry: { rect: [x, y, w, h] } }) => ({ widgetId: id, x, y, w, h })),
    md: [...new Set(designed.map(({ entry }) => entry.rect[1]))].flatMap((top) => {
      const row = designed.filter(({ entry }) => entry.rect[1] === top)
      return row.map(({ id, entry: { rect: [, y, , h] } }, index) => {
        const alone = row.length === 1 || (row.length % 2 === 1 && index === row.length - 1)
        return { widgetId: id, x: alone ? 0 : (index % 2) * 4, y: y * 4 + Math.floor(index / 2), w: alone ? 8 : 4, h }
      })
    }),
    sm: designed.map(({ id, entry: { rect: [x, y, , h] } }) => ({ widgetId: id, x: 0, y: y * 12 + x, w: 4, h })),
  } : null
  const widgets = designed ? designed.map(({ id, spec }) => ({ id, dashboardId: ids.dashboard, sourceId: ids.source,
    kind: spec.kind, schemaVersion: 1, spec, lockedAt: null }))
  : Array.from({ length: tableState ? 1 : 6 }, (_, index) => {
    const spec = WidgetDefinitionSchema.parse({ schemaVersion: 1, kind: 'stat', sourceId: ids.source,
      presentation: { title: ['Delivered tickets', 'Delivery rate', 'In progress', 'Awaiting review', 'Open tickets', 'Weekly throughput'][index] },
      binding: { value: 'value' } })
    if (tableState) Object.assign(spec, WidgetDefinitionSchema.parse({ schemaVersion: 1, kind: 'table', sourceId: ids.source,
      presentation: { title: 'Delivery evidence' }, binding: { columns: [
        { key: 'name', label: 'Delivery', ...(tableLinks ? { linkTo: 'url' } : {}) }, { key: 'date', label: 'Completed' }, { key: 'value', label: 'Tickets' },
      ], sort: { key: 'value', direction: 'desc' }, maxRows: 8 } }))
    return { id: uuid(10 + index), dashboardId: ids.dashboard, sourceId: ids.source, kind: tableState ? 'table' : 'stat',
      schemaVersion: 1, spec, lockedAt: null }
  })
  const layout = Object.fromEntries(['lg', 'md', 'sm'].map((size) => [size, widgets.map((widget, i) => ({
    widgetId: widget.id, x: 0, y: i * 6, w: size === 'lg' ? 12 : size === 'md' ? 8 : 4, h: 6,
  }))]))
  let dashboard = { id: ids.dashboard, title: design?.title ?? 'Delivery overview', projectId: ids.project, description: null,
    layout: designedLayout ?? layout, presentation: DashboardPresentationSchema.parse(design ? {
      insights: (design.insights ?? []).map((insight, index) => ({ id: uuid(60 + index), ...insight })),
    } : {}), revision: 1, createdBy: ids.user,
    createdByType: 'user', updatedAt: timestamp, widgets, viewerCanDelete: true,
    viewerCanEdit: true }
  let denied = false
  let deleted = false
  let failDeletion = false
  const deletions = []
  const layoutSaves = []
  const seals = []
  const sent = []
  const requests = []
  const creations = []
  let failCreation = false
  const publish = () => {
    for (const socket of sockets) socket.send(JSON.stringify({ type: 'event', event: 'dashboard.updated',
      data: { dashboardId: ids.dashboard, revision: dashboard.revision }, ts: new Date().toISOString() }))
  }
  const designedProjection = (widget) => {
    const { entry } = designed.find((row) => row.id === widget.id)
    const state = entry.state ?? 'fresh'
    const dataset = state === 'error' || state === 'loading' ? undefined : { schemaVersion: 1, fetchedAt: timestamp,
      columns: entry.data.columns, rows: state === 'empty' ? [] : entry.data.rows }
    return { widgetId: widget.id, dashboardId: ids.dashboard, projectId: ids.project, schemaVersion: 1,
      kind: widget.kind, state, definition: widget.spec, ...(state === 'loading' ? {} : { fetchedAt: timestamp }),
      ...(state === 'error' ? { errorCode: 'SOURCE_UNREACHABLE' } : {}), ...(dataset ? { dataset } : {}) }
  }
  const projection = (widget) => designed ? designedProjection(widget) : ({
      widgetId: widget.id, dashboardId: ids.dashboard, projectId: ids.project,
      schemaVersion: 1, kind: widget.kind, state: 'fresh', definition: widget.spec, fetchedAt: timestamp,
      dataset: { schemaVersion: 1, fetchedAt: timestamp, columns: tableState ? [
        { key: 'name', label: 'Delivery', type: 'string', nullable: false },
        { key: 'date', label: 'Completed', type: 'datetime', nullable: false },
        { key: 'value', label: 'Tickets', type: 'number', nullable: false },
        ...(tableLinks ? [{ key: 'url', label: 'Issue URL', type: 'string', nullable: true }] : []),
      ] : [{ key: 'value', label: 'Value', type: 'number', nullable: false }],
      rows: tableState ? tableState === 'empty' ? [] : Array.from({ length: 12 }, (_, index) => ({
        name: `Delivery ${index + 1}: verified weekly delivery evidence with a deliberately long reference`,
        date: timestamp, value: 1200 - index * 7,
        ...(tableLinks ? { url: [
          'https://unlikeotherai.sentry.io/issues/123/', 'javascript:alert(1)', 'data:text/html,unsafe', null,
          '/issues/123', 'http://localhost:5455/issues/456', 'https://user:secret@sentry.io/issues/123', '',
        ][index % 8] } : {}),
      })) : [{ value: dashboard.revision === 1 ? 24 : 31 }] } })
  const respond = async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    requests.push(`${request.method()} ${path}`)
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/v1/billing-platform/announcements/banner') return json(null)
    if (path === '/api/v1/identity/themes') return json(ThemeSettingsSchema.parse({
      themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'system',
      canManageOrganization: false, canManageTeam: false,
    }))
    if (personalAssistant && path === '/api/v1/messaging/personal-assistant') return json({ agent, channel, thread: null })
    if (path === '/api/v1/agents') return json(new URL(request.url()).searchParams.get('scope') === 'all' ? [agent] : [])
    if (path.endsWith('/browser-sessions')) return json({ sessions: [] })
    if (path.endsWith('/browser/tabs')) return json({ tabs: [], hasBrowser: false, quarantined: false, startPage: null })
    if (path === `/api/v1/integrations/dashboards/${ids.dashboard}/conversation`) return json({ channelId: ids.channel, threadId: ids.thread, agentId: ids.agent })
    if (path === `/api/v1/messaging/channels/${ids.channel}`) return json({ access: 'full', channel, viewerIsMember: true })
    if (path === `/api/v1/agents/threads/${ids.thread}/conversation`) return json({
      id: ids.thread, agentId: ids.agent, title: 'Delivery overview', titleIsDefault: false, source: null, isGeneral: false,
      channel: { id: ids.channel, label: channel.label, type: 'standard', systemChannelType: null, projectName: 'Delivery' },
      startedByUserId: ids.user, lastActivityAt: timestamp, lastMessagePreview: '', unreadCount: 0,
      activeRun: null, lastRunOutcome: null, ticket: null, document: null, createdAt: timestamp,
    })
    if (path === `/api/v1/messaging/threads/${ids.thread}/messages/${ids.root}`) return json({ message: messages[0] })
    if (path === `/api/v1/messaging/threads/${ids.thread}/messages`) {
      if (request.method() === 'POST') {
        const input = request.postDataJSON()
        const message = {
          ...messages[0], id: uuid(50 + sent.length), content: input.content, createdAt: new Date().toISOString(),
        }
        sent.push(input.content)
        messages.push(message)
        return json({ message, pendingAgentInvites: [] })
      }
      const rows = new URL(request.url()).searchParams.has('rootMessageId') ? [] : messages
      return route.fulfill({ json: { data: rows, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
    }
    // Edit mode saves each drag with the revision it read; leaving edit mode seals the sitting.
    if (path === `/api/v1/integrations/dashboards/${ids.dashboard}/layout` && request.method() === 'PUT') {
      const ifMatch = request.headers()['if-match']
      layoutSaves.push({ ifMatch, layout: request.postDataJSON() })
      if (ifMatch !== undefined && Number(ifMatch) !== dashboard.revision) {
        return route.fulfill({ status: 409, json: { error: { code: 'DASHBOARD_REVISION_CONFLICT',
          message: 'This dashboard changed; reload before applying another edit.',
          details: { currentRevision: dashboard.revision } } } })
      }
      dashboard = { ...dashboard, layout: request.postDataJSON(), revision: dashboard.revision + 1 }
      return json(dashboard)
    }
    if (path === `/api/v1/integrations/dashboards/${ids.dashboard}/versions` && request.method() === 'POST') {
      seals.push(dashboard.revision)
      return json({ sealed: true })
    }
    if (path === `/api/v1/integrations/dashboards/${ids.dashboard}`) {
      if (denied || deleted) return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not available' } } })
      if (request.method() === 'DELETE') {
        if (failDeletion) {
          failDeletion = false
          return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Please try again.' } } })
        }
        deletions.push(ids.dashboard)
        deleted = true
        return json({ deleted: true })
      }
      return json(dashboard)
    }
    if (path === '/api/v1/integrations/dashboards') {
      if (request.method() !== 'POST') return json(deleted ? [] : [dashboard])
      if (failCreation) {
        failCreation = false
        return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Please try again.' } } })
      }
      creations.push(request.postDataJSON())
      return json(dashboard)
    }
    const widget = dashboard.widgets.find((row) => path === `/api/v1/integrations/dashboard-widgets/${row.id}/data`)
    if (widget) return json(projection(widget))
    if (path === `/api/v1/integrations/dashboard-embeds/${uuid(90)}`) return json({
      visible: true, mode: 'live', projection: projection(dashboard.widgets[0]),
    })
    if (path === `/api/v1/integrations/dashboards/${ids.dashboard}/triggers`) return json([{
      id: uuid(80), agentId: ids.agent, type: 'scheduled', status: 'active', enabled: true,
      name: 'Weekly delivery review',
      config: { cron: '0 9 * * 1', timezone: 'Europe/London', prompt: 'Review delivery evidence every Monday.' },
      targetChannelId: ids.channel,
      targetThreadId: ids.thread, nextRunAt: '2026-10-05T08:00:00.000Z', createdAt: timestamp, updatedAt: timestamp,
    }])
    if (path === '/api/v1/workflows/settings/scoped') return json({ settings: [] })
    // A signed-in person's theme is their profile's, so a themed picture sets it there.
    if (theme && path === '/api/auth/me') {
      let profile
      await fallback.respond({ request: () => request, fulfill: (response) => { profile = response.json } })
      profile.data.user.preferences = { ...profile.data.user.preferences, theme }
      return route.fulfill({ json: profile })
    }
    return fallback.respond(route)
  }
  return {
    projection: () => projection(dashboard.widgets[0]),
    respond, sent, requests, creations, deletions, layoutSaves, seals, revision: () => dashboard.revision,
    allow: () => { denied = false },
    failNextDeletion: () => { failDeletion = true },
    failNextCreation: () => { failCreation = true },
    connect: (socket) => {
      sockets.add(socket)
      socket.onMessage(() => socket.send(JSON.stringify({ type: 'subscribed', scopes: [], snapshot: { agents: [] } })))
      socket.onClose(() => sockets.delete(socket))
    },
    update: () => {
      dashboard = { ...dashboard, revision: dashboard.revision + 1, widgets: dashboard.widgets.map((widget, i) => {
        const presentation = { ...widget.spec.presentation, title: 'Weekly throughput updated live' }
        return i === 5 ? { ...widget, spec: { ...widget.spec, presentation } } : widget
      }) }
      publish()
    },
    deny: () => { denied = true; publish() },
  }
}
