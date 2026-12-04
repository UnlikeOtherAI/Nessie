import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { CollabPresenceSnapshot } from '@nessie/schemas'

import {
  dbAvailable,
  seedSpreadsheetRoutes,
  type RouteActor,
  type SpreadsheetRouteFixture,
} from './spreadsheet-route-fixture.ts'

/**
 * Collaboration presence ingress, through the real routes
 * (docs/standards/collaboration-presence.md): the lane and `POST`/`DELETE`/`GET
 * …/presence` serve every page kind with a presence surface, under the page's
 * read grant, with the write modes refused to a reader, and a snapshot that is
 * a bounded listen rather than a stored roster.
 */

const dbTest = dbAvailable ? test : test.skip

const createPage = async (
  fixture: SpreadsheetRouteFixture,
  input: { spaceId?: string; kind?: 'document' | 'file'; title?: string } = {},
): Promise<string> => {
  const page = await fixture.prisma.knowledgePage.create({
    data: {
      organizationId: fixture.organizationId,
      projectId: fixture.projectId,
      spaceId: input.spaceId ?? fixture.spaceId,
      title: input.title ?? 'Q3 budget',
      kind: input.kind ?? 'document',
      createdBy: fixture.ids.owner,
    },
  })
  return page.id
}

const frame = (pageId: string, clientId: string, mode: 'viewing' | 'editing' | 'idle' = 'viewing') => ({
  clientId,
  reason: 'move',
  location: {
    surface: 'document', resourceId: pageId, mode,
    anchor: { kind: 'section', headingText: 'Pricing', ordinal: 0 },
  },
  ts: new Date().toISOString(),
})

const post = (fixture: SpreadsheetRouteFixture, actor: RouteActor, pageId: string, body: unknown) =>
  fixture.request(actor, { method: 'POST', url: `/api/knowledge-base/pages/${pageId}/presence`, payload: { frame: body } })

const snapshotOf = async (fixture: SpreadsheetRouteFixture, actor: RouteActor, pageId: string) => {
  const response = await fixture.request(actor, { method: 'GET', url: `/api/knowledge-base/pages/${pageId}/presence` })
  assert.equal(response.statusCode, 200, response.body)
  return (response.json() as { data: CollabPresenceSnapshot }).data
}

/** A pane on any replica: answers each request on the page by re-announcing, as a browser does. */
const answerRequests = (
  fixture: SpreadsheetRouteFixture,
  pageId: string,
  answer: () => Promise<void>,
): (() => void) => {
  const listener = (entry: { event: string; pageId: string }) => {
    if (entry.event === 'collab.presence.request' && entry.pageId === pageId) return answer()
  }
  fixture.publishListeners.add(listener)
  return () => { fixture.publishListeners.delete(listener) }
}

dbTest('a document page opens a live lane, and joining asks the peers to re-announce', async () => {
  const fixture = await seedSpreadsheetRoutes('collab-lane')
  // A real socket: the route hijacks the reply and never ends it.
  const address = await fixture.app.listen({ host: '127.0.0.1', port: 0 })
  const abort = new AbortController()
  try {
    const pageId = await createPage(fixture)
    const clientId = randomUUID()
    const response = await fetch(`${address}/api/knowledge-base/pages/${pageId}/live?clientId=${clientId}`, {
      headers: { 'x-spreadsheet-actor': 'reader' },
      signal: abort.signal,
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'text/event-stream')
    const reader = response.body?.getReader()
    await reader?.read()
    await reader?.cancel()
    const request = fixture.published.find((entry) => entry.event === 'collab.presence.request')
    assert.deepEqual(request?.data, { resourceId: pageId, fromClientId: clientId })
  } finally {
    abort.abort()
    await fixture.teardown()
  }
})

dbTest('a file node has no presence surface — except a markdown document stored as a file', async () => {
  const fixture = await seedSpreadsheetRoutes('collab-file-node')
  try {
    const pdf = await createPage(fixture, { kind: 'file', title: 'scan.pdf' })
    const lane = await fixture.request('owner', { method: 'GET', url: `/api/knowledge-base/pages/${pdf}/live?clientId=c1` })
    assert.equal(lane.statusCode, 404)
    assert.equal((lane.json() as { error: { code: string } }).error.code, 'KNOWLEDGE_PAGE_NOT_FOUND')
    assert.equal((await post(fixture, 'owner', pdf, frame(pdf, 'c1'))).statusCode, 404)

    const markdown = await createPage(fixture, { kind: 'file', title: 'Q3 budget.md' })
    assert.equal((await post(fixture, 'owner', markdown, frame(markdown, 'c1'))).statusCode, 200)
  } finally {
    await fixture.teardown()
  }
})

dbTest('a reader may say where they are, never that they are editing', async () => {
  const fixture = await seedSpreadsheetRoutes('collab-reader')
  try {
    const pageId = await createPage(fixture, { spaceId: fixture.readOnlySpaceId })
    assert.equal((await post(fixture, 'reader', pageId, frame(pageId, 'r1'))).statusCode, 200)
    assert.equal((await post(fixture, 'reader', pageId, frame(pageId, 'r1', 'idle'))).statusCode, 200)
    const refused = await post(fixture, 'reader', pageId, frame(pageId, 'r1', 'editing'))
    assert.equal(refused.statusCode, 400)
    assert.match(refused.body, /Only somebody who can edit this document/)
    assert.equal((await post(fixture, 'member', pageId, frame(pageId, 'm1', 'editing'))).statusCode, 200)

    // A frame may not describe another page than the one it was sent to.
    const other = await createPage(fixture)
    assert.equal((await post(fixture, 'member', pageId, frame(other, 'm1'))).statusCode, 400)

    // The server stamps who sent it; the sender cannot.
    const sent = fixture.published.filter((entry) => entry.event === 'collab.presence')
    const last = sent.at(-1)?.data as { participant: { type: string; id: string; color: string } }
    assert.deepEqual([last.participant.type, last.participant.id], ['user', fixture.ids.member])
    assert.match(last.participant.color, /^#[0-9a-fA-F]{6}$/)
  } finally {
    await fixture.teardown()
  }
})

dbTest('somebody outside the space is refused, and a view share lets them in as a viewer', async () => {
  const fixture = await seedSpreadsheetRoutes('collab-share')
  try {
    const pageId = await createPage(fixture, { spaceId: fixture.personalSpaceId })
    assert.equal((await post(fixture, 'outsider', pageId, frame(pageId, 'o1'))).statusCode, 403)
    assert.equal((await fixture.request('outsider', { method: 'GET', url: `/api/knowledge-base/pages/${pageId}/presence` })).statusCode, 403)
    assert.equal((await fixture.request('outsider', { method: 'GET', url: `/api/knowledge-base/pages/${pageId}/live?clientId=o1` })).statusCode, 403)

    await fixture.prisma.knowledgePageShare.create({
      data: {
        organizationId: fixture.organizationId, pageId, spaceId: fixture.personalSpaceId,
        granteeUserId: fixture.ids.outsider, grantedByUserId: fixture.ids.owner, access: 'view',
      },
    })
    assert.equal((await post(fixture, 'outsider', pageId, frame(pageId, 'o1'))).statusCode, 200)
    assert.equal((await post(fixture, 'outsider', pageId, frame(pageId, 'o1', 'editing'))).statusCode, 400)
  } finally {
    await fixture.teardown()
  }
})

dbTest('a page whose space belongs to another team is refused', async () => {
  const fixture = await seedSpreadsheetRoutes('collab-other-team')
  try {
    // Another team of the same organisation, with its own project, which the
    // owner also belongs to: teams are wholly independent, so membership of
    // both still shows only the selected team's pages.
    const otherProject = await fixture.prisma.project.create({
      data: { organizationId: fixture.organizationId, name: 'other project' },
    })
    const otherTeam = await fixture.prisma.team.create({ data: { projectId: otherProject.id, name: 'other team' } })
    await fixture.prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: fixture.ids.owner, role: 'member' } })
    await fixture.prisma.projectMember.create({ data: { projectId: otherProject.id, userId: fixture.ids.owner, role: 'owner' } })
    const otherSpace = await fixture.prisma.knowledgeSpace.create({
      data: {
        organizationId: fixture.organizationId, projectId: otherProject.id, teamId: otherTeam.id,
        name: 'other team space', visibility: 'project', createdBy: fixture.ids.owner,
      },
    })
    const page = await fixture.prisma.knowledgePage.create({
      data: {
        organizationId: fixture.organizationId, projectId: otherProject.id, spaceId: otherSpace.id,
        title: 'Their budget', kind: 'document', createdBy: fixture.ids.owner,
      },
    })
    const pageId = page.id
    // The owner's session has the fixture team selected; the page is another team's.
    const sent = await post(fixture, 'owner', pageId, frame(pageId, 'x1'))
    assert.notEqual(sent.statusCode, 200, sent.body)
    assert.ok(!fixture.published.some((entry) => entry.pageId === pageId), 'nothing reaches the lane')
  } finally {
    await fixture.teardown()
  }
})

dbTest('the snapshot is whoever re-announces, and empty after they leave', async () => {
  const fixture = await seedSpreadsheetRoutes('collab-snapshot')
  try {
    const pageId = await createPage(fixture)
    assert.deepEqual((await snapshotOf(fixture, 'owner', pageId)).participants, [], 'nobody answers: nobody is here')

    // A member's pane answers the snapshot's request.
    const stop = answerRequests(fixture, pageId, async () => {
      await post(fixture, 'member', pageId, { ...frame(pageId, 'member-pane'), reason: 'reannounce' })
    })
    const snapshot = await snapshotOf(fixture, 'owner', pageId)
    stop()
    assert.equal(snapshot.resourceId, pageId)
    assert.deepEqual(snapshot.participants.map((event) => [event.clientId, event.participant.id]),
      [['member-pane', fixture.ids.member]])
    const request = fixture.published.find((entry) => entry.event === 'collab.presence.request')
    assert.match((request?.data as { fromClientId: string }).fromClientId, /^snapshot:/)

    // The member closes the tab: the leave lands inside the window and wins.
    const leaving = answerRequests(fixture, pageId, async () => {
      await post(fixture, 'member', pageId, { ...frame(pageId, 'member-pane'), reason: 'reannounce' })
      await fixture.request('member', { method: 'DELETE', url: `/api/knowledge-base/pages/${pageId}/presence?clientId=member-pane` })
    })
    const after = await snapshotOf(fixture, 'owner', pageId)
    leaving()
    assert.deepEqual(after.participants, [])
  } finally {
    await fixture.teardown()
  }
})

dbTest('nobody can take another person off the page with their client id', async () => {
  const fixture = await seedSpreadsheetRoutes('collab-forged-leave')
  try {
    const pageId = await createPage(fixture)
    // Every reader of the lane sees the member's client id. Another reader
    // sends a leave and a frame under it inside the same window.
    const stop = answerRequests(fixture, pageId, async () => {
      await post(fixture, 'member', pageId, { ...frame(pageId, 'member-pane'), reason: 'reannounce' })
      await fixture.request('owner', { method: 'DELETE', url: `/api/knowledge-base/pages/${pageId}/presence?clientId=member-pane` })
      await post(fixture, 'owner', pageId, { ...frame(pageId, 'member-pane'), reason: 'reannounce' })
    })
    const snapshot = await snapshotOf(fixture, 'member', pageId)
    stop()
    const who = snapshot.participants.map((event) => [event.clientId, event.participant.id]).sort()
    assert.deepEqual(who, [['member-pane', fixture.ids.member], ['member-pane', fixture.ids.owner]].sort(),
      'the member is still there, and the owner is only ever themself')
    const leave = fixture.published.find((entry) => entry.event === 'collab.presence.leave')
    assert.deepEqual(leave?.data, { resourceId: pageId, clientId: 'member-pane', participantKey: `user:${fixture.ids.owner}` },
      'the server stamps whose leave it is')
  } finally {
    await fixture.teardown()
  }
})
