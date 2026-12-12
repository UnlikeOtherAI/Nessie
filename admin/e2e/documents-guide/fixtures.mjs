// Demo documents for the public user guide's screenshots (nessie.works/docs/documents).
// The admin runs unchanged; every API call it makes is answered here with an
// invented café business, Larkspur Coffee — no real people, customers or ids.
import { KnowledgePageSummarySchema, KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { createMailFixtures } from '../connected-mail/fixtures.mjs'

const { ids } = createMailFixtures()
const id = (n) => `00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`
export const spaceId = id(1)
export const opsSpaceId = id(2)
export const agentSpaceId = id(3)
export const agentId = id(4)
export const launchId = id(10)
export const recipesId = id(11)
export const quotesId = id(12)
export const planId = id(13)
export const costsId = id(14)
export const photosId = id(15)
export const boardId = id(16)
export const galetteId = id(17)
export const bunId = id(18)
export const quoteId = id(19)
export const hiringId = id(20)
export const notesId = id(21)
export const projectId = ids.project
export const userId = ids.user
const stamp = '2026-11-02T09:30:00.000Z'

export const planBody = `# Spring menu launch

We open the spring menu in all three cafés on **Monday 2 March**. This page is the plan everyone works from.

## What changes

- Two new bakes: the rhubarb galette and the cardamom bun. Recipes are in the Recipes folder.
- Oat milk becomes the default for iced drinks.
- The menu board is redrawn; the wireframe is in this folder.

## Who does what

| Task | Owner | Due |
| --- | --- | --- |
| Final recipe costs | Kitchen | 13 Feb |
| Supplier orders | Operations | 20 Feb |
| Menu board print | Design | 25 Feb |
| Staff tasting | Café leads | 27 Feb |

## Open questions

1. Do we keep the lemon tart through March?
2. Which supplier quote do we accept for flour? See *Supplier quotes*.
`

const page = (pageId, title, kind, parentPageId, options = {}) => {
  const { status = 'published', body = planBody, updatedAt = stamp, space = spaceId, ...metadata } = options
  const version = kind === 'folder' ? null : { id: pageId, pageId, versionNumber: 3,
    body: kind === 'document' ? body : null, bodyRef: null, attachmentId: kind === 'file' ? pageId : null,
    sourceContentHash: null, changeComment: null, authorId: ids.user, createdAt: updatedAt, authorType: 'user' }
  return {
    organizationId: ids.organization, projectId: ids.project, visibility: 'project', sensitivityTier: 'normal',
    taskId: null, createdBy: ids.user, deletedAt: null, revision: 3, childPageIds: [],
    id: pageId, spaceId: space, title, kind, parentPageId, metadata, position: 0, status,
    labels: [], summary: null, createdAt: stamp, updatedAt,
    latestVersion: version,
    publishedVersion: status === 'published' ? version : null,
    publishedVersionId: status === 'published' && version ? version.id : null,
    sourceRef: `knowledge:${pageId}`, visibilityReason: 'owner', policyChainTrace: [],
  }
}

const recipe = (title) => `# ${title}\n\nMakes 24. Bake at 190 °C for 22 minutes.\n`
const basePages = () => [
  page(launchId, 'Spring menu launch', 'folder', null),
  page(hiringId, 'Hiring', 'folder', null),
  page(notesId, 'Weekly café notes', 'document', null, { status: 'draft', updatedAt: '2026-11-06T16:10:00.000Z' }),
  page(recipesId, 'Recipes', 'folder', launchId),
  page(quotesId, 'Supplier quotes', 'folder', launchId),
  { ...page(planId, 'Launch plan', 'document', launchId, { updatedAt: '2026-11-05T11:20:00.000Z' }),
    labels: ['spring', 'launch'] },
  page(costsId, 'Menu costs', 'spreadsheet', launchId, { updatedAt: '2026-11-04T15:00:00.000Z' }),
  page(boardId, 'Menu board', 'package', launchId, { updatedAt: '2026-11-03T10:00:00.000Z' }),
  page(photosId, 'Café photos.zip', 'file', launchId),
  page(galetteId, 'Rhubarb galette', 'document', recipesId, { body: recipe('Rhubarb galette') }),
  page(bunId, 'Cardamom bun', 'document', recipesId, { status: 'draft', body: recipe('Cardamom bun') }),
  page(quoteId, 'Mill and Co flour quote.pdf', 'file', quotesId),
]

const baseSpace = {
  id: spaceId, spaceId, name: 'My Documents', canRead: true, canWrite: true, canManageAccess: true,
  visibility: 'private', writeRestricted: false, ownerAgentId: null, projectId: ids.project,
  metadata: { personal: true }, createdAt: stamp, updatedAt: stamp,
  memberAgentIds: [], memberUserIds: [], description: null,
  organizationId: ids.organization, teamId: ids.team, sensitivityTier: 'normal',
  createdBy: ids.user, deletedAt: null, projectName: 'Spring menu launch',
  ownerUserId: ids.user, userId: ids.user, sourceRef: `knowledge:${spaceId}`, visibilityReason: 'owner', policyChainTrace: [],
}
const meta = { total: 0, hasMore: false, nextCursor: null, prevCursor: null }
export const listing = (rows) => rows.map(row => KnowledgePageSummarySchema.parse({ ...row,
  latestVersion: row.latestVersion ? { ...row.latestVersion, body: null, bodyRef: null, changeComment: null } : null,
  publishedVersion: row.publishedVersion
    ? { ...row.publishedVersion, body: null, bodyRef: null, changeComment: null } : null,
}))

/** Answers the admin's API with the demo business. `extra(route, request, path, json)` runs first. */
export const installGuideFixtures = async (context, { project = false, extra } = {}) => {
  const shell = createMailFixtures()
  const pages = basePages()
  const mine = structuredClone(baseSpace)
  const space = project ? { ...mine, name: 'Spring menu launch — Documents', visibility: 'project',
    metadata: { projectDocuments: true } } : mine
  const personal = project ? { ...mine, id: id(5), spaceId: id(5) } : mine
  const ops = { ...structuredClone(baseSpace), id: opsSpaceId, spaceId: opsSpaceId, name: 'Café operations',
    visibility: 'organization', metadata: {}, projectName: null }
  const agentHome = { ...structuredClone(baseSpace), id: agentSpaceId, spaceId: agentSpaceId,
    name: 'Researcher — Documents', ownerAgentId: agentId, metadata: { agentDocuments: true } }
  const opsPages = [page(id(30), 'Opening checklist', 'document', null, { space: opsSpaceId }),
    page(id(31), 'Allergen matrix', 'spreadsheet', null, { space: opsSpaceId })]
  const agentPages = [page(id(32), 'Oat milk suppliers compared', 'document', null, { space: agentSpaceId })]
  for (const entry of [space, ops, agentHome]) KnowledgeSpaceResponseSchema.parse(entry)
  await context.addInitScript(() => {
    if (window.top !== window) return
    localStorage.setItem('nessie.admin.token', 'documents-guide-fixture')
    class QuietWebSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
      readyState = 1
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
      send() {}
      constructor() {
        super()
        setTimeout(() => { this.onopen?.(new Event('open')); this.dispatchEvent(new Event('open')) }, 50)
      }
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', async (route, request) => {
    const path = new URL(request.url()).pathname
    const json = (data, paging) => route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ data, ...(paging ? { meta: paging } : {}) }) })
    if (extra && await extra(route, request, path, json)) return
    // A document's live lane stays connecting: the screen shows no "paused" note.
    if (/^\/api\/v1\/knowledge\/pages\/[^/]+\/live$/.test(path)) return undefined
    if (path === `/api/v1/knowledge/pages/${photosId}/versions/${photosId}/archive`) return json({ tooLarge: false, entries: [
      { name: 'Café photos/', size: 0, compressedSize: 0, isDirectory: true, isText: false },
      { name: 'Café photos/counter.jpg', size: 412_000, compressedSize: 405_000, isDirectory: false, isText: false },
      { name: 'Café photos/window.jpg', size: 388_000, compressedSize: 381_000, isDirectory: false, isText: false },
      { name: 'Café photos/credits.txt', size: 120, compressedSize: 90, isDirectory: false, isText: true },
    ] })
    if (path === '/api/v1/identity/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
    if (path === '/api/v1/knowledge/root') return json({
      myDocuments: personal, projects: project ? [{ projectId, projectName: 'Spring menu launch', space }] : [],
      shared: [ops], agentHomes: [agentHome], agentHomesTruncated: false, sharedTruncated: false, sharedWithMeCount: 1,
    })
    if (path === '/api/v1/knowledge/spaces') {
      const listed = new URL(request.url()).searchParams.has('projectId') ? [space] : [space, ops, agentHome]
      return json(listed, { ...meta, total: listed.length })
    }
    if (path === '/api/v1/knowledge/my-docs') return json({ spaceId: personal.id })
    if (path === `/api/v1/knowledge/projects/${projectId}/documents`) return json(space)
    const foundSpace = [space, personal, ops, agentHome].find((entry) => path === `/api/v1/knowledge/spaces/${entry.id}`)
    if (foundSpace) return json(foundSpace)
    const spacePages = { [space.id]: pages, [opsSpaceId]: opsPages, [agentSpaceId]: agentPages }
    for (const [sid, rows] of Object.entries(spacePages)) {
      if (path === `/api/v1/knowledge/spaces/${sid}/pages`) return json(rows)
      if (path === `/api/v1/knowledge/spaces/${sid}/page-summaries`) return json(listing(rows))
    }
    if (path === '/api/v1/knowledge/storage-usage') return json({ usedBytes: '734003200', limitBytes: '10737418240' })
    const found = [...pages, ...opsPages, ...agentPages].find((entry) => path === `/api/v1/knowledge/pages/${entry.id}`)
    if (found) return json(found)
    if (path.endsWith('/document-triggers')) return json({ projectId, viewerCanCreateTriggers: true, reviews: [] })
    if (path.startsWith('/api/v1/knowledge/') && /annotations|attachments|backlinks|triggers|comments/.test(path)) return json([])
    if (path === '/api/v1/tasks/projects') return json([{ id: projectId, name: 'Spring menu launch',
      organizationId: ids.organization, avatarEmoji: '🌱', avatarAttachmentId: null,
      memberCount: 6, teamId: ids.team, viewerCanManage: true, visibility: 'public', createdAt: stamp, updatedAt: stamp }], meta)
    if (path === `/api/v1/tasks/projects/${projectId}/boards`) return json([])
    if (path === `/api/v1/agents/${agentId}/docs`) return json({ space: { ...agentHome, canRead: true } })
    return shell.respond(route, request)
  })
  return { pages, space }
}
