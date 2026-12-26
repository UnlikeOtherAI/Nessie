// What the family keeps: lists and their items, the calendar, notes, and the Safe's logins and
// documents.
import { randomUUID } from 'node:crypto'
import { at, now, stamp } from './households.mjs'
import { Refusal, bytes, found, isParent, made, on } from './routing.mjs'

// Lists: a list is a board of the family's project, an item a ticket on it.
function board(ctx) {
  if (ctx.params.project !== ctx.home.project) throw new Refusal(404, 'PROJECT_NOT_FOUND')
  return ctx.params.board ? found(ctx.home.boards.find((row) => row.id === ctx.params.board && !row.archivedAt)) : null
}
on('GET /api/v1/tasks/projects/:project/boards', (ctx) => {
  board(ctx)
  return ctx.home.boards
})
on('POST /api/v1/tasks/projects/:project/boards', (ctx) => {
  board(ctx)
  const name = String(ctx.body.name ?? '').trim()
  if (!name) throw new Refusal(400, 'VALIDATION_ERROR')
  return made(ctx.home.board(name, false, stamp(now())))
})
on('PATCH /api/v1/tasks/projects/:project/boards/:board', (ctx) => Object.assign(board(ctx), { name: ctx.body.name }))
on('GET /api/v1/tasks/projects/:project/boards/:board/tasks', (ctx) => ({
  tasks: ctx.home.tasks.filter((row) => row.boardId === board(ctx).id),
}))
on('POST /api/v1/tasks/projects/:project/boards/:board/remove', (ctx) => {
  if (!isParent(ctx.asker)) throw new Refusal(403, 'FORBIDDEN')
  board(ctx).archivedAt = stamp(now())
  return { removed: true }
})

const task = (ctx) => found(ctx.home.tasks.find((row) => row.id === ctx.params.task), 'TASK_NOT_FOUND')
function touched(row) {
  row.updatedAt = stamp(now())
  return row
}
on('POST /api/v1/tasks', (ctx) => {
  const row = ctx.home.task(ctx.body.boardId, ctx.body.title)
  return made(Object.assign(row, { createdAt: stamp(now()), updatedAt: stamp(now()), createdByUserId: ctx.asker.id }))
})
on('POST /api/v1/tasks/archive-done', (ctx) => {
  const done = ctx.home.tasks.filter((row) => row.boardId === ctx.body.boardId && row.status === 'done' && !row.archivedAt)
  for (const row of done) row.archivedAt = stamp(now())
  return { archived: done.length }
})
on('GET /api/v1/tasks/:task', task)
on('PATCH /api/v1/tasks/:task', (ctx) => touched(Object.assign(task(ctx), ctx.body)))
on('POST /api/v1/tasks/:task/move', (ctx) => {
  const done = ctx.body.columnId.endsWith('-done')
  return touched(Object.assign(task(ctx), { columnId: ctx.body.columnId, status: done ? 'done' : 'todo' }))
})
on('POST /api/v1/tasks/:task/assign', (ctx) => touched(Object.assign(task(ctx), { assigneeUserId: ctx.body.assigneeUserId })))
on('GET /api/v1/tasks/:task/attachments', (ctx) => ({ attachments: task(ctx).photos ?? [] }))
on('POST /api/v1/tasks/:task/attachments', (ctx) => {
  const row = task(ctx)
  row.photos = [...(row.photos ?? []), ...ctx.body.attachmentIds.map((id) => ({ ...found(ctx.home.uploads[id]), removed: false }))]
  return { attachments: row.photos }
})

// The calendar. Everybody's seven days, with who each entry is for.
// As the server does, an entry is also on the row of everybody it names; an app draws it once.
const namedOn = (home, person) => home.events
  .filter((event) => event.everyone || event.attendees.includes(person.id))
  .map(({ id, start, end, allDay, title, everyone, attendees }, index) => ({
    id: `n${index}`, eventId: id, kind: 'event', start, end, allDay, title,
    ...(everyone ? { everyone } : { people: attendees }),
  }))
on('GET /api/v1/comms/calendar/team-week', ({ home, asker }) => {
  const roster = Object.values(home.people)
  const colour = (row) => home.settings[row.id]?.['person.colour'] ?? null
  return {
    from: stamp(at(0)), to: stamp(at(7)),
    roster: roster.map((row) => ({ userId: row.id, displayName: row.displayName, self: row.id === asker.id, colour: colour(row) })),
    people: roster.map((row) => ({
      userId: row.id, displayName: row.displayName, self: row.id === asker.id, colour: colour(row),
      sharing: home.settings[row.id]?.['calendar.teamVisibility'] ?? 'busy', calendar: 'not_connected', events: namedOn(home, row),
      workingHours: null, timeOff: [], connections: [],
    })),
    items: home.tasks.filter((row) => row.dueDate && !row.archivedAt).map((row) => ({
      id: row.id, title: row.title, due: row.dueDate, assigneeUserId: row.assigneeUserId, done: row.status === 'done',
      projectId: row.projectId,
    })),
    calendars: home.calendars.map((row) => ({ ...row, events: home.events })),
  }
})
on('POST /api/v1/comms/calendars', ({ home, body }) => {
  home.calendars = [{ id: randomUUID(), kind: 'team', name: body.name, mine: false, canChange: true }]
  return made(home.calendars[0])
})
on('POST /api/v1/comms/calendars/:calendar/events', ({ home, params, body }) => {
  found(home.calendars.find((row) => row.id === params.calendar), 'CALENDAR_NOT_FOUND')
  const row = home.event(body.title, new Date(body.start), new Date(body.end), { allDay: body.allDay })
  return made(Object.assign(row, body))
})
const entry = (ctx) => found(ctx.home.events.find((row) => row.id === ctx.params.event), 'EVENT_NOT_FOUND')
on('PUT /api/v1/comms/calendars/events/:event', (ctx) => Object.assign(entry(ctx), { location: null, notes: null }, ctx.body))
on('DELETE /api/v1/comms/calendars/events/:event', (ctx) => ctx.home.events.splice(ctx.home.events.indexOf(entry(ctx)), 1)[0])

// Notes and documents. A shelf is a space: the family's, a person's own, or the Safe's.
function space(home, key, name) {
  return {
    id: home.space(key), ownerAgentId: null, name, description: null, metadata: { projectDocuments: true }, writeRestricted: false,
    canWrite: true, canManageAccess: true, organizationId: home.org, teamId: home.team, visibility: 'project', deletedAt: null,
  }
}
on('POST /api/v1/knowledge/my-docs', ({ home, asker }) => ({ spaceId: home.space('mine:' + asker.id) }))
on('POST /api/v1/knowledge/projects/:project/documents', ({ home, asker, params }) => {
  if (params.project === home.project) return space(home, 'family', 'Family notes')
  const safe = home.safeProject
  if (safe?.id !== params.project) throw new Refusal(404, 'PROJECT_NOT_FOUND')
  if (!isParent(asker) && !safe.members.has(asker.id)) throw new Refusal(403, 'FORBIDDEN')
  return space(home, 'safe', 'Safe')
})
/** The spaces a person may read: the family's and their own, and the Safe's for whoever keeps it. */
function readable(home, asker) {
  const mine = [home.spaces.family, home.spaces['mine:' + asker.id]]
  if (home.safeProject && (isParent(asker) || home.safeProject.members.has(asker.id))) mine.push(home.spaces.safe)
  return mine.filter(Boolean)
}
function shelf(ctx) {
  if (!readable(ctx.home, ctx.asker).includes(ctx.params.space)) throw new Refusal(404, 'SPACE_NOT_FOUND')
  return ctx.params.space
}
const page = (ctx) => found(
  ctx.home.pages.find((row) => row.id === ctx.params.page && readable(ctx.home, ctx.asker).includes(row.spaceId)),
  'KNOWLEDGE_PAGE_NOT_FOUND')
on('GET /api/v1/knowledge/spaces/:space/page-summaries', (ctx) => ctx.home.pages
  .filter((row) => row.spaceId === shelf(ctx))
  // A summary carries no text: the page itself does.
  .map((row) => ({ ...row, latestVersion: { ...row.latestVersion, body: null }, childPageIds: [], sizeBytes: '0' })))
on('POST /api/v1/knowledge/spaces/:space/pages', (ctx) => made(Object.assign(
  ctx.home.page(shelf(ctx), ctx.body.title, null, { kind: ctx.body.kind, minutes: 0 }), { createdBy: ctx.asker.id })))
on('GET /api/v1/knowledge/pages/:page', page)
// Whether the reader may write: everybody who sees one of a family's shelves may.
on('GET /api/v1/knowledge/directory/pages/:page', (ctx) => ({ page: page(ctx), listInSpace: true, canEditSharedPage: false }))
on('GET /api/v1/knowledge/directory/spaces/:space', (ctx) => ({ root: { id: shelf(ctx), canWrite: true } }))
on('PATCH /api/v1/knowledge/pages/:page', (ctx) => {
  const row = page(ctx)
  // The apps quote the revision, as the header asks; the API takes it with quotes and without.
  const read = ctx.headers['if-match']?.replace(/^(?:W\/)?"(.*)"$/, '$1')
  if (read !== undefined && Number(read) !== row.revision) throw new Refusal(409, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')
  if ('title' in ctx.body) row.title = ctx.body.title
  if ('summary' in ctx.body) row.summary = ctx.body.summary
  if ('body' in ctx.body) row.latestVersion.body = ctx.body.body
  if (ctx.body.version === true) row.latestVersion = { ...row.latestVersion, id: randomUUID(), versionNumber: row.latestVersion.versionNumber + 1 }
  return Object.assign(row, { revision: row.revision + 1, updatedAt: stamp(now()) })
})
on('DELETE /api/v1/knowledge/pages/:page', (ctx) => Object.assign(page(ctx), { status: 'archived', updatedAt: stamp(now()) }))
on('POST /api/v1/knowledge/transfers', (ctx) => {
  if (!readable(ctx.home, ctx.asker).includes(ctx.body.target?.spaceId)) throw new Refusal(404, 'SPACE_NOT_FOUND')
  for (const id of ctx.body.pageIds) {
    Object.assign(page({ ...ctx, params: { page: id } }), { spaceId: ctx.body.target.spaceId, updatedAt: stamp(now()) })
  }
  return { status: 'done', operation: ctx.body.operation, pageIds: ctx.body.pageIds }
})
on('POST /api/v1/knowledge/spaces/:space/files', (ctx) => {
  if (!ctx.file) throw new Refusal(400, 'VALIDATION_ERROR')
  const row = ctx.home.page(shelf(ctx), ctx.file.name, null, { kind: 'file', mime: ctx.file.mime, attachmentId: randomUUID(), minutes: 0 })
  ctx.home.files[row.latestVersion.id] = { bytes: ctx.file.bytes, mime: ctx.file.mime }
  return made(row)
})
on('GET /api/v1/knowledge/pages/:page/versions/:version/download', (ctx) => {
  page(ctx)
  const file = found(ctx.home.files[ctx.params.version], 'VERSION_NOT_FOUND')
  return bytes(file.bytes, file.mime)
})
// The one upload door: a photo for a message or a list item.
on('POST /api/v1/knowledge/uploads', (ctx) => {
  if (!ctx.file) throw new Refusal(400, 'VALIDATION_ERROR')
  const row = { id: randomUUID(), filename: ctx.file.name, mime: ctx.file.mime, sizeBytes: ctx.file.bytes.length }
  ctx.home.uploads[row.id] = row
  return made(row)
})

// Logins in the Safe. No read returns a password; Show asks for it.
function keeps(ctx) {
  const safe = ctx.home.safeProject
  return Boolean(safe) && !ctx.asker.supervised && (isParent(ctx.asker) || safe.members.has(ctx.asker.id))
}
function login(ctx) {
  if (!keeps(ctx)) throw new Refusal(403, 'FORBIDDEN')
  return found(ctx.home.secrets.find((row) => row.reference === ctx.params.reference && row.status === 'active'), 'SECRET_NOT_FOUND')
}
const shown = ({ value, ...row }, asker) => ({ ...row, viewerMayManage: isParent(asker) })
on('GET /api/v1/workflows/secrets', (ctx) => (keeps(ctx) ? ctx.home.secrets.map((row) => shown(row, ctx.asker)) : []))
on('POST /api/v1/workflows/secrets', (ctx) => {
  if (!isParent(ctx.asker)) throw new Refusal(403, 'FORBIDDEN')
  if (ctx.body.scopeType !== 'project' || ctx.body.scopeId !== ctx.home.safeProject?.id || !ctx.body.value) {
    throw new Refusal(400, 'VALIDATION_ERROR')
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(ctx.body.name ?? '')) throw new Refusal(400, 'VALIDATION_ERROR')
  const row = ctx.home.login(ctx.body, ctx.body.value)
  ctx.home.secrets.push(row)
  return made(shown(row, ctx.asker))
})
on('PATCH /api/v1/workflows/secrets/:reference', (ctx) => {
  const row = login(ctx)
  for (const field of ['description', 'userName', 'webAddress', 'note']) if (field in ctx.body) row[field] = ctx.body[field]
  return shown(Object.assign(row, { updatedAt: stamp(now()) }), ctx.asker)
})
on('POST /api/v1/workflows/secrets/:reference/rotate', (ctx) => {
  if (!ctx.body.value) throw new Refusal(400, 'VALIDATION_ERROR')
  return shown(Object.assign(login(ctx), { value: ctx.body.value, rotatedAt: stamp(now()) }), ctx.asker)
})
on('POST /api/v1/workflows/secrets/:reference/reveal', (ctx) => ({ value: login(ctx).value, hideAfterSeconds: 30 }))
on('POST /api/v1/workflows/secrets/:reference/revoke', (ctx) => shown(Object.assign(login(ctx), { status: 'revoked' }), ctx.asker))
