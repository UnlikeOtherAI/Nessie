import { applyPackageDelta, ChannelDirectoryEntrySchema, parseDocumentPackage, starterWireframe } from '@nessie/schemas'
import { installPresenceFixture, documentId, feed } from '../collab-presence/fixture.mjs'
import { documentListing, projectId, spaceId } from '../document-reader/fixtures.mjs'

export { documentId, spaceId }
const stamp = '2026-11-04T12:00:00.000Z'
const agentId = '99000000-0000-4000-8000-000000000010'

export const createWireframeFixture = () => ({
  page: null, pages: [], listings: [], posts: [], messages: [], conflictNext: false,
  content: starterWireframe({ title: 'Website', home: 'Home', about: 'About', footer: 'Shared footer' }),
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
  // A real empty folder entry point: creation must return and open the saved package.
  documentFixture.listedPages.splice(0)
  state.listings.push(documentFixture.listedPages)
  const channel = {
    id: ids.channel, defaultThreadId: '99000000-0000-4000-8000-000000000011', label: 'Wireframe Designer',
    createdAt: stamp, updatedAt: stamp, lastMessageAt: stamp, unreadCount: 0,
    organizationId: ids.organization, projectId: ids.project, projectName: 'Launch',
    teamId: ids.team, teamName: 'Delivery', scope: 'project', slug: 'wireframe-designer',
    type: 'dm', visibility: 'private', systemChannelType: 'system_agent',
    dmUserId: ids.user, isGroupDm: false, memberRole: 'owner', viewerIsMember: true,
    viewerCanManage: false, viewerCanManageAgents: false,
  }
  const agent = { id: agentId, name: 'Wireframe Designer', role: 'Wireframe designer',
    status: 'idle', visibility: 'team', lastActivityAt: stamp, todosEnabled: false,
    systemManaged: true, systemSlug: 'wireframe-designer', agentKind: 'shared',
    channelIds: [ids.channel], createdAt: stamp, updatedAt: stamp }
  const channelEntry = ChannelDirectoryEntrySchema.parse({ access: 'full', channel, viewerIsMember: true })
  await context.route('**/api/**', async (route, request) => {
    const path = new URL(request.url()).pathname
    const json = data => route.fulfill({ json: { data } })
    if (path === `/api/knowledge-base/spaces/${spaceId}/pages` && request.method() === 'POST') {
      const input = request.postDataJSON()
      if (input.kind !== 'package') throw new Error('Expected a package creation')
      state.content = parseDocumentPackage(input.body)
      Object.assign(state.page, { title: input.title, parentPageId: input.parentPageId,
        latestVersion: { ...state.page.latestVersion, body: input.body } })
      for (const listing of state.listings) listing.push(state.page)
      return json(state.page)
    }
    if (path === `/api/knowledge-base/pages/${documentId}`) return json(state.page)
    if (path === `/api/knowledge-base/directory/pages/${documentId}`) return json({
      page: documentListing([state.page])[0], listInSpace: true, shared: null,
      home: { spaceId, spaceName: 'My Documents', rootKind: 'project', projectId,
        projectName: 'Hotel operations', ownerAgentId: null, parentPath: [] },
    })
    if (path === `/api/knowledge-base/pages/${documentId}/package` && request.method() === 'PATCH') {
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
    if (path === `/api/knowledge-base/pages/${documentId}/package/conversation`) {
      return json({ agentId, channelId: ids.channel, threadId: ids.thread })
    }
    if (path === `/api/channels/${ids.channel}`) return json(channelEntry)
    if (path === '/api/channels') return json([channel])
    if (path === '/api/agents' || path === '/api/agents/all') return json([agent])
    if (path === `/api/agents/${agentId}/conversations`) return route.fulfill({
      json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } },
    })
    if (path === `/api/threads/${ids.thread}/conversation`) return json({
      id: ids.thread, agentId, title: 'Website', titleIsDefault: false, isGeneral: false,
      channel, startedByUserId: ids.user, lastActivityAt: stamp, lastMessagePreview: null,
      unreadCount: 0, activeRun: null, lastRunOutcome: null, createdAt: stamp,
    })
    if (path === `/api/threads/${ids.thread}/messages`) {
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
    if (path === `/api/channels/${ids.channel}/members`) return json([])
    return route.fallback()
  })
  return { baseline, posts, fixture }
}
