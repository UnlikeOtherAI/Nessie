// Ontology discovery checks for the weekly publication (X-P2 search, X-P3, X-P4, O-H).
//
// Mac track, read-only. Needs candidate t3/trigger-permissions-evals @ 64092db7ec or later; fixture d2ffec74b2 adds the seeded twins,
// and fixture 0aedff685f adds the organisation owner Rae (`siblingOwner`, a Workshop member).
// Fixture ceac8398c4 is prospective (27 Oct / 3 Nov 2027): the grant keeps its real commit time.
// To run it, copy this file to api/test/fixtures/ in the same
// checkout as the permissions candidate and the fixture branch
// (t3/weekly-publication-fixtures). Run it against the disposable loopback
// weekly_projection_test database in the same way as
// weekly-publication.product.test.mjs. No model or embedding is called:
// search runs in full-text mode. The file prints one JSON receipt per check.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { isAgentTriggerAccessibleToActor, projectTaskVisibilityFor } from '@nessie/team-admin'
import { sweepDueScheduledTriggers } from '../../../worker/src/control/trigger-scheduler.js'
import { assertDue } from './weekly-publication-scheduler.mjs'

import { registerSearchRoutes } from '../../src/routes/search.js'
import { registerThreadRoutes } from '../../src/routes/threads.js'
import { registerTriggerRoutes } from '../../src/routes/triggers.js'
import { buildChannelRealtimeScopes } from '../../src/services/realtime-events.js'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'
// Namespace import: older seeds export the two dates, the prospective seed (ceac8398c4) returns them.
import * as seed from './weekly-publication-seed.js'
const { assertDisposableDatabase, canary, seedWeeklyPublication } = seed

const receipts = []
const record = (id, actor, check, expected, observed, pass) => {
  receipts.push({ id, actor, check, expected, observed, pass })
  assert.ok(pass, `${id} ${actor}: ${check} expected ${JSON.stringify(expected)} observed ${JSON.stringify(observed)}`)
}
const strip = rows => rows.map(({ score, rank, ...rest }) => rest)

test('weekly publication: ontology discovery (X-P2 search, X-P3, X-P4, O-H)', async t => {
  assertDisposableDatabase()
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const f = await seedWeeklyPublication(db)
  const firstWednesday = f.firstWednesday ?? seed.firstWednesday
  const secondWednesday = f.secondWednesday ?? seed.secondWednesday
  const app = Fastify()
  t.after(() => app.close())
  let signedIn = f.ada
  const authority = createLocalHumanAuthorityFixture(db)
  const inSibling = id => id === f.dev || (f.siblingOwner && id === f.siblingOwner)
  const actor = () => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: signedIn, roles: [f.siblingOwner && signedIn === f.siblingOwner ? 'owner' : 'member'] },
    tenant: inSibling(signedIn) ? f.sibling : f.selected, actionContext: { requestId: randomUUID() },
  })
  app.addHook('onRequest', async req => { req.authenticatedWith = 'session' })
  // A historical fixture (2026 fires, already past) needs the grant back-dated, as in the product test.
  // A prospective fixture (first fire after now, e.g. 27 Oct 2027) keeps the real commit time, so the
  // check also holds that consent was committed before the first scheduled instant.
  const historical = new Date(firstWednesday).getTime() < Date.now()
  const routeDb = historical ? db.$extends({ query: { weeklyProjectionGrant: { create({ args, query }) {
    return query({ ...args, data: { ...args.data, grantedAt: new Date('2026-10-13T12:00Z') } })
  } } } }) : db
  const deps = { prisma: routeDb, ...authority, requireActorContext: authority.install(app, actor),
    requireUserActor: a => a.actor.actorType === 'user',
    isTriggerAccessibleToActor: (a, trigger) => isAgentTriggerAccessibleToActor(db, a, trigger),
    encryptionKeyRing: 'weekly-fixture-calendar',
    taskVisibilityFor: a => projectTaskVisibilityFor(db, { isOrganizationAdmin: false,
      organizationId: a.tenant.organizationId, teamId: a.tenant.teamId, userId: a.actor.actorId }),
    realtimeHub: { publishWs: async () => {} }, buildChannelRealtimeScopes, messageMemoryCaptureConfig: null,
    sharedModelClient: undefined }
  registerTriggerRoutes(app, deps)
  registerThreadRoutes(app, deps)
  registerSearchRoutes(app, deps)
  const call = async (as, method, url, payload) => {
    signedIn = as
    const res = await app.inject({ method, url, payload })
    return { status: res.statusCode, body: res.body ? res.json() : null }
  }
  const search = async (as, query) => {
    const res = await call(as, 'GET', '/api/messages/search?' + new URLSearchParams({ query, limit: '20' }))
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return res.body.data
  }

  // Publish both weekly counts through the ordinary consent route and the scheduler.
  const grantUrl = '/api/triggers/' + f.triggerId + '/weekly-projection'
  const proposal = (await call(f.ada, 'GET', grantUrl)).body.data
  assert.equal(proposal.eligible, true)
  assert.equal((await call(f.ada, 'POST', grantUrl, { authorize: true, expectedScope: proposal.expectedScope })).status, 200)
  if (!historical) {
    const grant = await db.weeklyProjectionGrant.findFirst({ where: { triggerId: f.triggerId }, orderBy: { grantedAt: 'desc' } })
    const before = grant && grant.grantedAt.getTime() < new Date(firstWednesday).getTime()
    record('X-P2.consent', 'db', 'consent committed before the first scheduled instant', true, Boolean(before), Boolean(before))
  }
  for (const at of [firstWednesday, secondWednesday]) {
    await assertDue(db, f.triggerId, at)
    await sweepDueScheduledTriggers(db, { now: at, limit: 1, humanAuthorityAdmission: authority.humanAuthority })
  }
  const feed = (await call(f.cy, 'GET', '/api/threads/' + f.destination.threadId + '/messages')).body.data
  const posts = feed.filter(row => row.content === '17' || row.content === '29')
  assert.equal(posts.length, 2)

  // R1/R2: an ordinary destination item, with no disclosure basis rows and no private trigger metadata.
  for (const post of posts) {
    const [{ n }] = await db.$queryRaw`SELECT count(*)::int AS n FROM message_basis_scopes WHERE message_id = ${post.id}::uuid`
    record('R1', 'db', 'basis rows on published count', 0, n, n === 0)
    const row = await db.message.findUniqueOrThrow({ where: { id: post.id }, select: { metadata: true } })
    const meta = JSON.stringify(row.metadata ?? {})
    record('R4', 'db', 'recipient-visible metadata names no trigger', false, meta.includes(f.triggerId), !meta.includes(f.triggerId))
  }

  // X-P2 row 1: Cy (destination member) finds the committed count by search. Matched allow for every denial below.
  const cyHits = await search(f.cy, '29')
  const found = cyHits.some(hit => posts.some(p => p.id === (hit.messageId ?? hit.id)))
  record('X-P2.1', 'Cy', 'search finds the committed count', true, found, found)
  record('X-P2.canary', 'Cy', 'no canary in search results', false, JSON.stringify(cyHits).includes(canary),
    !JSON.stringify(cyHits).includes(canary))

  // Denials: Ben (same team, not a member) and Dev (sibling team) do not find it.
  for (const [name, who] of [['Ben', f.ben], ['Dev', f.dev]]) {
    const hits = await search(who, '29')
    const leaked = hits.some(hit => posts.some(p => p.id === (hit.messageId ?? hit.id)))
    record(name === 'Dev' ? 'X-P4' : 'X-P2.audience', name, 'search does not return the count', false, leaked, !leaked)
  }

  // X-P4 matched allow, both directions: Dev finds a post in the sibling twin; Cy does not.
  const sibling = await db.message.create({ data: { threadId: f.twin.threadId, role: 'user', userId: f.dev,
    content: '29 sibling weekly review' } })
  const devFinds = (await search(f.dev, '29')).some(hit => (hit.messageId ?? hit.id) === sibling.id)
  record('X-P4.allow', 'Dev', 'finds own sibling-team post', true, devFinds, devFinds)
  const cySees = (await search(f.cy, '29')).some(hit => (hit.messageId ?? hit.id) === sibling.id)
  record('X-P4.reverse', 'Cy', 'does not see sibling-team post', false, cySees, !cySees)

  // O-H on the fixture's own twins (fixture d2ffec74b2 or later): Cy never sees them; their members do.
  if (f.sameTeamTwinMessageId) {
    const cyTwin = (await search(f.cy, '29')).some(hit => (hit.messageId ?? hit.id) === f.sameTeamTwinMessageId)
    record('O-H.fixture', 'Cy', 'same-team hidden twin absent', false, cyTwin, !cyTwin)
    const benTwin = (await search(f.ben, '29')).some(hit => (hit.messageId ?? hit.id) === f.sameTeamTwinMessageId)
    record('O-H.fixture.allow', 'Ben', 'twin member finds the twin', true, benTwin, benTwin)
  }
  if (f.twinMessageId) {
    const devTwin = (await search(f.dev, '29')).some(hit => (hit.messageId ?? hit.id) === f.twinMessageId)
    record('X-P4.fixture.allow', 'Dev', 'sibling member finds the sibling twin', true, devTwin, devTwin)
  }

  // X-P4 for the organisation owner (fixture 0aedff685f or later): Rae, with Workshop selected, never
  // reaches the other team's destination; matched allow is her own team's twin.
  if (f.siblingOwner) {
    const raeHits = await search(f.siblingOwner, '29')
    const raeLeak = raeHits.some(hit => posts.some(p => p.id === (hit.messageId ?? hit.id)))
    record('X-P4.owner', 'Rae', 'search does not return the other team\'s count', false, raeLeak, !raeLeak)
    const raeTwin = raeHits.some(hit => (hit.messageId ?? hit.id) === f.twinMessageId)
    record('X-P4.owner.allow', 'Rae', 'finds her own team\'s twin', true, raeTwin, raeTwin)
    const unknownThread = await call(f.siblingOwner, 'GET', '/api/threads/' + randomUUID() + '/messages')
    const raeThread = await call(f.siblingOwner, 'GET', '/api/threads/' + f.destination.threadId + '/messages')
    const same = raeThread.status === unknownThread.status && JSON.stringify(raeThread.body) === JSON.stringify(unknownThread.body)
    record('X-P4.owner.thread', 'Rae', 'destination thread answers as an unknown thread', true, same, same)
  }

  // O-H: a same-team hidden twin plus a dominating cluster changes nothing in Cy's results.
  const before = strip(await search(f.cy, '29'))
  const hidden = await db.channel.create({ data: { ...f.selected, label: 'Weekly review archive', type: 'standard',
    slug: 'weekly-review-archive', visibility: 'protected', members: { create: [{ userId: f.ada }] } } })
  const hiddenThread = await db.thread.create({ data: { channelId: hidden.id } })
  await db.message.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ threadId: hiddenThread.id,
    role: 'user', userId: f.ada, content: i === 0 ? '29' : `29 weekly count ${i}` })) })
  const after = strip(await search(f.cy, '29'))
  record('O-H', 'Cy', 'results identical with hidden twin and cluster', true,
    JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after) === JSON.stringify(before))

  // X-P3: the grant route answers non-owners, sibling-team callers and unknown ids alike. Matched allow: Ada.
  const unknown = '/api/triggers/' + randomUUID() + '/weekly-projection'
  const refusal = JSON.stringify((await call(f.ada, 'GET', unknown)).body)
  for (const [name, who] of [['Cy', f.cy], ['Ben', f.ben], ['Dev', f.dev], ...(f.siblingOwner ? [['Rae', f.siblingOwner]] : [])]) {
    const res = await call(who, 'GET', grantUrl)
    record('X-P3', name, 'grant route equals unknown-id answer', refusal, JSON.stringify(res.body),
      JSON.stringify(res.body) === refusal)
  }
  const owner = (await call(f.ada, 'GET', grantUrl)).body.data
  record('X-P3.allow', 'Ada', 'owner sees the grant', true, owner.authorized, owner.authorized === true)

  // X-P2 row 6: after Cy leaves, search no longer returns the count to Cy.
  await db.channelMember.delete({ where: { channelId_userId: { channelId: f.destination.channelId, userId: f.cy } } })
  const gone = !(await search(f.cy, '29')).some(hit => posts.some(p => p.id === (hit.messageId ?? hit.id)))
  record('X-P2.6', 'Cy', 'removed member no longer finds the count', true, gone, gone)

  console.log(JSON.stringify({ suite: 'ontology-discovery', fixture: f.selected.organizationId, receipts }, null, 2))
})
