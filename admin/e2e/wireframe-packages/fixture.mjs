import { applyPackageDelta, ChannelDirectoryEntrySchema, parseDocumentPackage } from '@nessie/schemas'
import { linkedWireframe } from '../../../packages/knowledge/test/linked-wireframe-fixture.mjs'
import { installPresenceFixture, documentId, feed } from '../collab-presence/fixture.mjs'
import { documentListing, projectId, spaceId } from '../document-reader/fixtures.mjs'

export { documentId, spaceId }
export const siblingId = '99000000-0000-4000-8000-0000000000aa'
export const deniedSiblingId = '99000000-0000-4000-8000-0000000000bb'
const stamp = '2026-11-04T12:00:00.000Z'
const agentId = '99000000-0000-4000-8000-000000000010'

/** A second package in the same folder that owns the route `sklad`, as a prototype split in two does. */
const siblingContent = () => {
  const file = (body) => JSON.stringify({ specVersion: '1.1', ...body }, null, 2) + '\n'
  return { formatVersion: 1, type: 'wireframe', settings: { mode: 'card' }, files: {
    'content/manifest.yaml': file({ documentType: 'manifest', id: 'manifest', manifest: {
      projectId: 'wireframe', name: 'Sklad', schemaVersion: '1.1' } }),
    'content/sitemap.yaml': file({ documentType: 'sitemap', id: 'sitemap', defaultTemplate: 'main', routes: [
      { id: 'sklad', path: '/sklad', page: 'sklad' }] }),
    'content/templates.yaml': file({ documentType: 'templates', id: 'templates', templates: { main: {
      layout: { type: 'stack', gap: 16, padding: 24 }, regions: [{ id: 'main', kind: 'slot' }] } } }),
    'content/components.yaml': file({ documentType: 'components', id: 'components', components: {} }),
    'content/pages/sklad.yaml': file({ documentType: 'page', id: 'sklad', page: { id: 'sklad', template: 'main',
      viewport: { device: 'web', width: 960, height: 720 }, slots: [{ slotId: 'main', content: [
        { id: 'sklad_heading', component: 'heading', props: { text: 'Sklad module', level: 1 } }] }] } }),
  } }
}

export const createWireframeFixture = () => ({
  page: null, sibling: null, pages: [], listings: [], posts: [], messages: [], conflictNext: false,
  siblingBodyReads: 0, siblingRouteReads: 0,
  content: linkedWireframe({ title: 'Website', home: 'Home', about: 'About', footer: 'Shared footer' }),
})

export const publishPackage = async state => {
  for (const page of state.pages) {
    await feed(page, [['package.changed', { pageId: documentId, revision: state.page.revision }]])
  }
}

export const installWireframeFixture = async (context, state,
  { baseline = false, projectDocuments = false, readOnly = false } = {}) => {
  const { fixture, posts } = await installPresenceFixture(context, { projectDocuments, readOnly })
  const { ids, documentFixture } = fixture
  const original = documentFixture.listedPages.find(row => row.id === documentId)
  if (!state.page) state.page = { ...original, kind: 'package', title: 'Website', parentPageId: null,
    status: 'published', latestVersion: { ...original.latestVersion, body: JSON.stringify(state.content) } }
  if (!state.sibling) state.sibling = { ...state.page, id: siblingId, title: 'Sklad', kind: 'package',
    latestVersion: { ...state.page.latestVersion, body: JSON.stringify(siblingContent()) } }
  // A real empty folder entry point: creation must return and open the saved package.
  documentFixture.listedPages.splice(0)
  state.listings.push(documentFixture.listedPages)
  const channel = {
    id: ids.channel, defaultThreadId: '99000000-0000-4000-8000-000000000011', label: 'Web Designer',
    createdAt: stamp, updatedAt: stamp, lastMessageAt: stamp, unreadCount: 0,
    organizationId: ids.organization, projectId: ids.project, projectName: 'Launch',
    teamId: ids.team, teamName: 'Delivery', scope: 'project', slug: 'wireframe-designer',
    type: 'dm', visibility: 'private', systemChannelType: 'system_agent',
    dmUserId: ids.user, isGroupDm: false, memberRole: 'owner', viewerIsMember: true,
    viewerCanManage: false, viewerCanManageAgents: false,
  }
  const agent = { id: agentId, name: 'Web Designer', role: 'web designer',
    status: 'idle', visibility: 'team', lastActivityAt: stamp, todosEnabled: false,
    systemManaged: true, systemSlug: 'wireframe-designer', agentKind: 'shared',
    channelIds: [ids.channel], createdAt: stamp, updatedAt: stamp }
  const channelEntry = ChannelDirectoryEntrySchema.parse({ access: 'full', channel, viewerIsMember: true })
  await context.route('**/api/**', async (route, request) => {
    const path = new URL(request.url()).pathname
    const json = data => route.fulfill({ json: { data } })
    if (path === `/api/v1/knowledge/spaces/${spaceId}/pages` && request.method() === 'POST') {
      const input = request.postDataJSON()
      if (input.kind !== 'package') throw new Error('Expected a package creation')
      state.content = parseDocumentPackage(input.body)
      Object.assign(state.page, { title: input.title, parentPageId: input.parentPageId,
        latestVersion: { ...state.page.latestVersion, body: input.body } })
      state.sibling.parentPageId = input.parentPageId
      for (const listing of state.listings) listing.push(state.page)
      return json(state.page)
    }
    if (path === `/api/v1/knowledge/pages/${documentId}`) return json(state.page)
    if (path === `/api/v1/knowledge/pages/${deniedSiblingId}/package/routes`) {
      return route.fulfill({ status: 403, json: { error: { code: 'POLICY_DENIED', message: 'Access denied' } } })
    }
    if (path === `/api/v1/knowledge/pages/${siblingId}/package/routes`) {
      state.siblingRouteReads++
      return json({ spaceId, parentPageId: state.sibling.parentPageId,
        routes: [{ id: 'sklad', file: 'content/pages/sklad.yaml' }] })
    }
    if (path === `/api/v1/knowledge/pages/${documentId}/package/routes`) {
      return json({ spaceId, parentPageId: state.page.parentPageId,
        routes: [{ id: 'home', file: 'content/pages/home.yaml' }, { id: 'about', file: 'content/pages/about.yaml' }] })
    }
    if (path === `/api/v1/knowledge/pages/${siblingId}`) {
      state.siblingBodyReads++
      return json(state.sibling)
    }
    if (path === `/api/v1/knowledge/directory/pages/${siblingId}`) return json({
      page: documentListing([state.sibling])[0], listInSpace: true, shared: null,
      home: { spaceId, spaceName: 'My Documents', rootKind: 'project', projectId,
        projectName: 'Hotel operations', ownerAgentId: null, parentPath: [] },
    })
    if (path === `/api/v1/knowledge/directory/pages/${documentId}`) return json({
      page: documentListing([state.page])[0], listInSpace: true, shared: null,
      home: { spaceId, spaceName: 'My Documents', rootKind: 'project', projectId,
        projectName: 'Hotel operations', ownerAgentId: null, parentPath: [] },
    })
    if (path === `/api/v1/knowledge/pages/${documentId}/package` && request.method() === 'PATCH') {
      const delta = request.postDataJSON()
      if (state.conflictNext || delta.revision !== state.page.revision) {
        state.conflictNext = false
        return route.fulfill({ status: 409, json: { error: {
          code: 'KNOWLEDGE_PAGE_REVISION_CONFLICT', message: 'Newer edits exist',
        } } })
      }
      state.content = applyPackageDelta(state.content, delta)
      state.page.latestVersion.body = JSON.stringify(state.content)
      state.page.revision++
      await route.fulfill({ json: { data: state.page } })
      await publishPackage(state)
      return
    }
    if (path === `/api/v1/knowledge/pages/${documentId}/live-draft`) return json({ draft: null })
    if (path === `/api/v1/knowledge/pages/${documentId}/steps`) return json({ undo: null, redo: null })
    if (path === `/api/v1/knowledge/pages/${documentId}/design-conversation`) {
      return json({ agentId, channelId: ids.channel, threadId: ids.thread })
    }
    if (path === `/api/v1/messaging/channels/${ids.channel}`) return json(channelEntry)
    if (path === '/api/v1/messaging/channels') return json([channel])
    if (path === '/api/v1/agents' || path === '/api/v1/agents/all') return json([agent])
    if (path === `/api/v1/agents/${agentId}/conversations`) return route.fulfill({
      json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } },
    })
    if (path === `/api/v1/agents/threads/${ids.thread}/conversation`) return json({
      id: ids.thread, agentId, title: 'Website', titleIsDefault: false, source: null, isGeneral: false,
      channel, startedByUserId: ids.user, lastActivityAt: stamp, lastMessagePreview: null,
      unreadCount: 0, activeRun: null, lastRunOutcome: null, createdAt: stamp,
    })
    if (path === `/api/v1/messaging/threads/${ids.thread}/messages`) {
      if (request.method() === 'POST') {
        const input = request.postDataJSON()
        state.posts.push(input)
        const message = { id: crypto.randomUUID(), threadId: ids.thread, content: input.content,
          role: 'user', userId: ids.user, createdAt: stamp, metadata: { wireframeContext: input.wireframeContext } }
        state.messages.push(message)
        return json({ message, pendingAgentInvites: [] })
      }
      return json(state.messages)
    }
    if (path === `/api/v1/messaging/channels/${ids.channel}/members`) return json([])
    return route.fallback()
  })
  return { baseline, posts, fixture }
}
