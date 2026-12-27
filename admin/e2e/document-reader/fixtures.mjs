import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import {
  DeepTestProjectsResponseSchema, EntityRelatedResponseSchema, KnowledgePageSummarySchema, KnowledgeSpaceResponseSchema,
  PendingMandatoryActionSchema, TICKET_DOCUMENT_LINK, TIME_ZONE_SETTING_KEY, TimeZoneSettingSchema,
} from '@nessie/schemas'

const { ids } = createMailFixtures()

export const spaceId = '00000000-0000-4000-8000-000000000091'
export const folderId = '00000000-0000-4000-8000-000000000092'
export const nestedId = '00000000-0000-4000-8000-000000000093'
export const reportId = '00000000-0000-4000-8000-000000000094'
export const plainId = '00000000-0000-4000-8000-000000000095'
export const otherSpaceId = '00000000-0000-4000-8000-000000000096'
export const otherPageId = '00000000-0000-4000-8000-000000000097'
export const agentSpaceId = '00000000-0000-4000-8000-000000000098'
export const agentPageId = '00000000-0000-4000-8000-000000000099'
export const agentId = '00000000-0000-4000-8000-000000000100'
export const htmlId = '00000000-0000-4000-8000-000000000101'
export const archiveId = '00000000-0000-4000-8000-000000000102'
export const extractedFolderId = '00000000-0000-4000-8000-000000000103'
export const extractedFileId = '00000000-0000-4000-8000-000000000104'
export const sharedSpaceId = '00000000-0000-4000-8000-000000000105'
export const sharedDocId = '00000000-0000-4000-8000-000000000106'
export const projectId = ids.project
const stamp = '2026-10-08T12:00:00.000Z'
export const markdown = `# Laundry options

## Key takeaways

**Outsourcing** reduces equipment needs. [12][18]

- Hotels retain control in-house. [18]
- Seasonal demand changes the comparison. [12]

| Option | Space |
| --- | --- |
| In-house | Equipment room |
| Outsourced | Linen storage |

\`Literal [99]\` is code.

## References

[12] Laundry operations guide — https://example.com/laundry
[18] Hotel linen study — https://example.org/hotel
`
const page = (id, title, kind, parentPageId, metadata = {}) => ({
  organizationId: ids.organization, projectId: ids.project, visibility: 'private', sensitivityTier: 'normal',
  taskId: null, createdBy: ids.user, deletedAt: null, revision: 0, childPageIds: [],
  id, spaceId, title, kind, parentPageId, metadata, position: 0, status: 'draft',
  labels: [], summary: null, createdAt: stamp, updatedAt: stamp,
  latestVersion: kind === 'folder' ? null : { id, pageId: id, versionNumber: 1,
    body: markdown, bodyRef: null, attachmentId: null, sourceContentHash: null,
    changeComment: null, authorId: ids.user, createdAt: stamp, authorType: 'user' },
  publishedVersion: null, publishedVersionId: null,
  sourceRef: `knowledge:${id}`, visibilityReason: 'owner', policyChainTrace: [],
})
const pages = [
  page(folderId, 'Hotel operations', 'folder', null),
  page(nestedId, 'Laundry', 'folder', folderId),
  page(reportId, 'In-house vs outsourced hotel laundry', 'document', nestedId,
    { deepWaterReport: { runId: reportId, reportFileId: reportId } }),
  page(plainId, 'Markdown notes', 'document', nestedId),
  { ...page(htmlId, 'Rich text notes', 'document', nestedId), latestVersion: {
    ...page(htmlId, '', 'document', null).latestVersion,
    body: '<h2>Rich text section</h2><p><strong>Legacy</strong> document.</p>',
  } },
]
const otherPage = { ...page(otherPageId, 'Other space notes', 'document', null), spaceId: otherSpaceId }
otherPage.latestVersion.body += `\n\n[Open saved report](/knowledge-base?spaceId=${spaceId}&pageId=${reportId})`
const agentPage = { ...page(agentPageId, 'Agent notes', 'document', null), spaceId: agentSpaceId }
const space = {
  id: spaceId, spaceId, name: 'My Documents', canRead: true, canWrite: true, canManageAccess: true,
  visibility: 'private', writeRestricted: false, ownerAgentId: null, projectId: ids.project,
  metadata: { personal: true }, createdAt: stamp, updatedAt: stamp,
  memberAgentIds: [], memberUserIds: [], description: null,
  organizationId: ids.organization, teamId: ids.team, sensitivityTier: 'normal',
  createdBy: ids.user, deletedAt: null, projectName: 'Hotel operations',
  ownerUserId: ids.user, sourceRef: `knowledge:${spaceId}`, visibilityReason: 'owner', policyChainTrace: [],
}
const otherSpace = { ...space, id: otherSpaceId, spaceId: otherSpaceId, name: 'Shared Documents', metadata: {} }
const agentSpace = { ...space, id: agentSpaceId, spaceId: agentSpaceId, name: 'Researcher — Documents',
  ownerAgentId: agentId, metadata: { agentDocuments: true } }
const spaces = [space, otherSpace, agentSpace]
for (const entry of spaces) KnowledgeSpaceResponseSchema.parse(entry)
const meta = { total: 0, hasMore: false, nextCursor: null, prevCursor: null }
export const documentListing = (rows) => rows.map(row => KnowledgePageSummarySchema.parse({ ...row,
  latestVersion: row.latestVersion ? { ...row.latestVersion, body: null, bodyRef: null, changeComment: null } : null,
  publishedVersion: row.publishedVersion
    ? { ...row.publishedVersion, body: null, bodyRef: null, changeComment: null } : null,
}))
export const installDocumentFixtures = async (
  context, { includeArchive = false, includeShared = false, readOnly = false,
    liveUpdates = false, projectDocuments = false } = {},
) => {
  const shell = createMailFixtures()
  const sharedByUserId = '00000000-0000-4000-8000-000000000107'
  const sharedDoc = { ...page(sharedDocId, 'Shared handover', 'document', null),
    createdBy: sharedByUserId, spaceId: sharedSpaceId }
  sharedDoc.latestVersion.authorId = sharedByUserId
  const sharedHome = { spaceId: sharedSpaceId, spaceName: 'My Docs', rootKind: 'personal',
    projectId, projectName: null, ownerAgentId: null, parentPath: [] }
  const sharedRow = { id: sharedDoc.id, kind: 'document', title: sharedDoc.title, status: sharedDoc.status,
    createdBy: sharedDoc.createdBy, createdAt: stamp, updatedAt: stamp,
    home: sharedHome, indexing: { state: 'not_applicable' }, mime: null, sizeBytes: null,
    sharedAt: stamp, sharedByUserId, access: 'view' }
  const received = { active: includeShared, page: sharedDoc, row: sharedRow }
  const archive = { ...page(archiveId, 'Photos.tar.gz', 'file', nestedId), latestVersion: {
    ...page(archiveId, '', 'file', nestedId).latestVersion, body: null, attachmentId: archiveId,
  } }
  const listedPages = structuredClone(includeArchive ? [...pages, archive] : pages)
  const scopedSpaces = structuredClone(spaces)
  const readerReads = { deepTestProjects: 0, mandatory: 0, timeZone: 0, ticketDocuments: new Set() }
  const documentFixture = { listedPages, otherSpace: scopedSpaces[1], extraSpace: null, received, readerReads }
  const visibleSpace = readOnly ? { ...scopedSpaces[0], canWrite: false } : scopedSpaces[0]
  if (projectDocuments) Object.assign(visibleSpace, {
    name: 'Hotel operations — Documents', metadata: { projectDocuments: true },
  })
  const personalSpace = projectDocuments ? { ...space, id: '00000000-0000-4000-8000-000000000090',
    spaceId: '00000000-0000-4000-8000-000000000090' } : visibleSpace
  await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204 }))
  await context.addInitScript((live) => {
    if (window.top !== window) return
    localStorage.setItem('nessie.admin.token', 'document-reader-fixture')
    class QuietWebSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
      readyState = 1
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
      send() {}
    }
    if (!live) window.WebSocket = QuietWebSocket
  }, liveUpdates)
  await context.route('**/api/**', async (route, request) => {
    const { pathname: path, search, searchParams: params } = new URL(request.url())
    const json = (data, paging) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ data, ...(paging ? { meta: paging } : {}) }) })
    const method = request.method()
    if (method === 'GET' && path === '/api/v1/integrations/mandatory-actions' && !search) {
      readerReads.mandatory++
      return json(PendingMandatoryActionSchema.array().parse([]))
    }
    // A project permalink also mounts ProjectsSidebarNav for this member.
    if (method === 'GET' && path === '/api/v1/integrations/deeptest/projects' && !search) {
      readerReads.deepTestProjects++
      return json(DeepTestProjectsResponseSchema.parse({
        locked: false, projects: [], waiting: [], people: [],
      }))
    }
    if (path === '/api/v1/workflows/settings/scoped'
      && params.getAll('keys').some(keys => keys.split(',').includes(TIME_ZONE_SETTING_KEY))) {
      // The shared mail fixture otherwise answers every scoped read with [].
      // This reader has chosen a zone, so the shell has no device zone to PUT.
      if (method !== 'GET' || params.size !== 3 || params.get('keys') !== TIME_ZONE_SETTING_KEY
        || params.get('scope') !== 'user' || params.get('teamId') !== ids.team) {
        shell.unhandled.push({ method, pathname: path, search })
        return route.fulfill({ status: 400, json: { error: { code: 'BAD_REQUEST', message: 'Unexpected zone query' } } })
      }
      readerReads.timeZone++
      return json({ settings: [{
        key: TIME_ZONE_SETTING_KEY, value: TimeZoneSettingSchema.parse({ timeZone: 'UTC' }),
        setAtScope: 'user', lockedAtScope: null, canEdit: true, lockedHere: false,
      }] })
    }
    const tickets = TICKET_DOCUMENT_LINK.inverse
    if (method === 'GET' && path === '/api/v1/messaging/related' && params.size === 3
      && params.get('kind') === 'document' && params.get('links') === tickets.id) {
      const id = params.get('id')
      const source = [...listedPages, otherPage, agentPage, ...(received.active ? [sharedDoc] : [])]
        .find(item => item.kind === 'document' && item.id === id)
      if (source) {
        readerReads.ticketDocuments.add(id)
        return json(EntityRelatedResponseSchema.parse({
          seed: { kind: 'document', id },
          groups: [{ group: tickets.id, state: 'empty', labelKey: tickets.labelKey }],
        }))
      }
    }
    if (includeArchive && path === `/api/v1/knowledge/pages/${archiveId}/versions/${archiveId}/archive`) {
      return json({ tooLarge: false, entries: [
        { name: 'Photos/', size: 0, compressedSize: 0, isDirectory: true, isText: false },
        { name: 'Photos/notes.txt', size: 5, compressedSize: 5, isDirectory: false, isText: true },
      ] })
    }
    if (includeArchive && path === `/api/v1/knowledge/pages/${archiveId}/versions/${archiveId}/archive/entry`) {
      return json({ text: 'hello', truncated: false })
    }
    if (includeArchive && path === `/api/v1/knowledge/pages/${archiveId}/versions/${archiveId}/unarchive`
      && request.method() === 'POST') {
      if (listedPages.some((entry) => entry.id === extractedFolderId)) {
        return route.fulfill({ status: 409, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'ARCHIVE_FOLDER_EXISTS', message: 'Folder exists' } }) })
      }
      listedPages.push(page(extractedFolderId, 'Photos', 'folder', nestedId))
      listedPages.push(page(extractedFileId, 'notes.txt', 'file', extractedFolderId))
      return route.fulfill({ status: 201, contentType: 'application/json',
        body: JSON.stringify({ data: { folderId: extractedFolderId, title: 'Photos' } }) })
    }
    if (path === '/api/v1/identity/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
    if (path === '/api/v1/knowledge/root') return json({
      myDocuments: personalSpace, projects: projectDocuments ? [{
        projectId, projectName: 'Hotel operations', space: visibleSpace,
      }] : [],
      shared: [scopedSpaces[1], ...(documentFixture.extraSpace ? [documentFixture.extraSpace] : [])]
        .filter(entry => !entry.deletedAt),
      agentHomes: [agentSpace],
      agentHomesTruncated: false, sharedTruncated: false, sharedWithMeCount: received.active ? 1 : 0,
    })
    if (includeShared && path === '/api/v1/knowledge/shared-with-me') {
      return received.active ? json([sharedRow], { ...meta, total: 1 }) : json([], meta)
    }
    if (received.active && path === `/api/v1/knowledge/directory/pages/${sharedDocId}`) {
      return json({ page: documentListing([sharedDoc])[0], home: sharedHome, listInSpace: false, shared: sharedRow })
    }
    if (received.active && path === `/api/v1/knowledge/pages/${sharedDocId}`) return json(sharedDoc)
    if (path === '/api/v1/knowledge/spaces') {
      const listed = new URL(request.url()).searchParams.has('projectId')
        ? [visibleSpace] : [visibleSpace, ...scopedSpaces.slice(1)].filter(entry => !entry.deletedAt)
      return json(listed, { ...meta, total: listed.length })
    }
    if (path === '/api/v1/knowledge/my-docs') return json({ spaceId: personalSpace.id })
    if (path === `/api/v1/knowledge/projects/${projectId}/documents`) return json(visibleSpace)
    if (scopedSpaces[1].deletedAt && path.startsWith(`/api/v1/knowledge/spaces/${otherSpaceId}`)) {
      return route.fulfill({ status: 404, json: { error: { code: 'KNOWLEDGE_SPACE_NOT_FOUND' } } })
    }
    const foundSpace = [visibleSpace, personalSpace, ...scopedSpaces.slice(1)]
      .find((entry) => path === `/api/v1/knowledge/spaces/${entry.id}`)
    if (foundSpace) return json(foundSpace)
    if (path === `/api/v1/knowledge/spaces/${spaceId}/pages`) return json(listedPages)
    if (path === `/api/v1/knowledge/spaces/${otherSpaceId}/pages`) return json([otherPage])
    if (path === `/api/v1/knowledge/spaces/${agentSpaceId}/pages`) return json([agentPage])
    if (path === `/api/v1/knowledge/spaces/${spaceId}/page-summaries`) return json(documentListing(listedPages))
    if (path === `/api/v1/knowledge/spaces/${otherSpaceId}/page-summaries`) return json(documentListing([otherPage]))
    if (path === `/api/v1/knowledge/spaces/${agentSpaceId}/page-summaries`) return json(documentListing([agentPage]))
    if (path === '/api/v1/knowledge/storage-usage') return json({ usedBytes: '1000', limitBytes: null })
    const exact = [...listedPages, otherPage, agentPage].find(entry => path === `/api/v1/knowledge/directory/pages/${entry.id}`)
    if (exact) {
      const homeSpace = scopedSpaces.find(entry => entry.id === exact.spaceId)
      return json({ page: documentListing([exact])[0], listInSpace: true, shared: null,
        home: { spaceId: exact.spaceId, spaceName: homeSpace.name, rootKind: 'personal', projectId,
          projectName: null, ownerAgentId: homeSpace.ownerAgentId, parentPath: [] } })
    }
    const found = [...listedPages, otherPage, agentPage].find((entry) => path === `/api/v1/knowledge/pages/${entry.id}`)
    if (found) return json(found)
    const lane = /^\/api\/v1\/knowledge\/pages\/([^/]+)\/(live|presence)$/.exec(path)
    if (lane && [...listedPages, otherPage, agentPage, ...(includeShared ? [sharedDoc] : [])]
      .some(entry => entry.id === lane[1] && entry.kind !== 'file')) {
      if (lane[2] === 'live' && request.method() === 'GET') {
        return route.fulfill({ contentType: 'text/event-stream', body: ': stream connected\n\n' })
      }
      if (lane[2] === 'presence' && request.method() === 'DELETE') return json({ left: true })
      if (lane[2] === 'presence' && request.method() === 'POST') return json({ published: true })
    }
    if (path === '/api/v1/integrations/dashboards' && request.method() === 'GET') return json([], meta)
    if (path === '/api/v1/executors/folder-sync' && request.method() === 'GET') return json({ computers: [] })
    if (path.endsWith('/document-triggers')) return json({
      projectId, viewerCanCreateTriggers: false, reviews: [],
    })
    if (path.startsWith('/api/v1/knowledge/') && /annotations|attachments|backlinks|triggers/.test(path)) return json([])
    if (path === '/api/v1/tasks/projects') return json([{ id: projectId, name: 'Hotel operations',
      organizationId: ids.organization, avatarEmoji: null, avatarAttachmentId: null,
      memberCount: 1, teamId: ids.team, viewerCanManage: true, visibility: 'public', createdAt: stamp, updatedAt: stamp }], meta)
    if (path === `/api/v1/tasks/projects/${projectId}/boards`) return json([])
    if (path === `/api/v1/agents/${agentId}/docs`) return json({ space: { ...agentSpace, canRead: true } })
    return shell.respond(route, request)
  })
  return { ...shell, documentFixture: Object.assign(documentFixture, { visibleSpace }) }
}
