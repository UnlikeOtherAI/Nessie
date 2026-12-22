import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerPlatformAnnouncementRoutes } from '../src/routes/platform-announcements.js'
import type { RouteDeps } from '../src/routes/types.js'

test('private notes require a current human super-admin in the selected UnlikeOtherAI team on every page', async () => {
  const app = Fastify()
  const teamId = 'cmrs7h6tz0005s61g7ocb1qi6'
  const identity = { teamId, organizationId: 'external' }
  const context = {
    actor: { actorType: 'user', actorId: 'reader' }, tenant: { teamId: 'selected', organizationId: 'org' },
    actionContext: { uoaIdentity: identity, agentCredentialId: undefined as string | undefined },
  }
  let superAdmin = false
  let bound = true
  registerPlatformAnnouncementRoutes(app, {
    requireActorContext: () => context, requireUserActor: () => true,
    prisma: {
      user: { findUnique: async () => ({ superAdmin }) },
      team: { findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        assert.equal(where.id, 'selected')
        assert.equal(where.externalTeamId, teamId)
        assert.equal(where.externalOrgId, 'external')
        return bound ? { id: 'selected' } : null
      } },
      platformNewsArticle: { findMany: async () => [] },
      platformNewsReadState: { findUnique: async () => null },
    },
  } as unknown as RouteDeps)
  const news = '/api/v1/billing-platform/news'
  const url = news + '/internal-release-notes'
  const denied = async () => {
    assert.equal((await app.inject(news)).json().data.internalNotes, undefined)
    const response = await app.inject(url)
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().data, undefined)
  }
  try {
    await denied()
    superAdmin = true
    identity.teamId = 'other'
    await denied()
    identity.teamId = teamId
    bound = false
    await denied()
    bound = true
    context.actor.actorType = 'agent'
    await denied()
    context.actor.actorType = 'user'
    context.actionContext.agentCredentialId = 'paired'
    await denied()
    context.actionContext.agentCredentialId = undefined
    const feed = (await app.inject(news)).json().data
    assert.equal(feed.internalNotes, true)
    assert.equal(feed.notes, undefined)
    assert.equal((await app.inject(url + '?teamId=other')).statusCode, 400)
    const response = await app.inject(url)
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    const { notes, before } = response.json().data
    assert.equal(notes.length, 10)
    assert.ok(notes.every((note: { audience: string }) => note.audience === 'internal'))
    assert.equal(before, notes[9].id)
    const next = url + '?before=' + before
    assert.ok((await app.inject(next)).json().data.notes[0].id < before)
    superAdmin = false
    assert.equal((await app.inject(next)).statusCode, 403)
  } finally {
    await app.close()
  }
})
