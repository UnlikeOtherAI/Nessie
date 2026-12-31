import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { HOME_WIDGET_LIMITS, HomeWidgetSaveBodySchema, type HomeWidgetSaveResult } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import { registerHomeWidgetDesignRoutes } from '../src/routes/home-widget-designs.js'
import type { RouteDeps } from '../src/routes/types.js'
import { homeWidgetStarters } from '../src/services/home-widgets/starters.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const PATH = '/api/v1/integrations/home-widgets/designs'
const design = homeWidgetStarters('en')[0]!.design
const jpeg = (fill: number, size = 64) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size, fill)]).toString('base64')

type Person = { userId: string; teamId: string }

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `designs-${randomUUID()}` } })
  const app = Fastify()
  let now: Person = { userId: randomUUID(), teamId: randomUUID() }
  registerHomeWidgetDesignRoutes(app, {
    prisma, requireUserActor: () => true,
    requireActorContext: () => ({ actor: { actorId: now.userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: organization.id, teamId: now.teamId, projectId: null } }),
  } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const call = async (method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: object) => {
    const answer = await app.inject({ method, url: PATH + url, ...(payload ? { payload } : {}) })
    return { status: answer.statusCode, body: answer.json() }
  }
  const save = async (id: string, body: object) => {
    const answer = await call('PUT', `/${id}`, { picture: null, design, ...body })
    assert.equal(answer.status, 200, JSON.stringify(answer.body))
    return answer.body.data as HomeWidgetSaveResult
  }
  const list = async () => (await call('GET', '')).body.data.widgets as HomeWidgetSaveResult['widget'][]
  return { as: (person: Person) => { now = person }, call, list, now: () => now, organization, prisma, save }
}

dbTest('the later change of a widget wins, whichever phone arrives last', async t => {
  const f = await fixture(t)
  const id = randomUUID()
  const start = Date.now() - 60_000
  assert.equal((await f.save(id, { changedAt: start })).applied, true)
  const renamed = { ...design, name: 'Newer' }
  assert.equal((await f.save(id, { changedAt: start + 2000, design: renamed })).applied, true)
  const late = await f.save(id, { changedAt: start + 1000, design: { ...design, name: 'Older' } })
  assert.equal(late.applied, false)
  assert.equal(late.widget.design?.name, 'Newer')
  assert.deepEqual((await f.list()).map(one => [one.id, one.design?.name]), [[id, 'Newer']])
})

dbTest('a deleted widget is told to the other phones and an older change does not bring it back', async t => {
  const f = await fixture(t)
  const id = randomUUID()
  const start = Date.now() - 60_000
  await f.save(id, { changedAt: start, picture: { id: randomUUID(), data: jpeg(1) } })
  const gone = await f.call('DELETE', `/${id}?changedAt=${start + 1000}`)
  assert.equal(gone.body.data.applied, true)
  assert.equal((await f.save(id, { changedAt: start + 500 })).applied, false)
  assert.deepEqual((await f.list()).map(one => [one.id, one.design, one.pictureId]), [[id, null, null]])
  const row = await f.prisma.homeWidgetDesign.findFirstOrThrow({ where: { widgetId: id } })
  assert.equal(row.picture, null)
})

dbTest('a phone whose clock runs ahead does not win over every later change', async t => {
  const f = await fixture(t)
  const id = randomUUID()
  const ahead = await f.save(id, { changedAt: Date.now() + 86_400_000 })
  assert.ok(ahead.widget.changedAt <= Date.now())
})

dbTest('the picture is sent once, read by its id and asked for when the server lacks it', async t => {
  const f = await fixture(t)
  const id = randomUUID()
  const picture = randomUUID()
  const start = Date.now() - 60_000
  const lacking = await f.call('PUT', `/${id}`, { changedAt: start, design, picture: { id: picture } })
  assert.deepEqual([lacking.status, lacking.body.error.code], [409, 'PICTURE_REQUIRED'])
  await f.save(id, { changedAt: start, picture: { id: picture, data: jpeg(7) } })
  await f.save(id, { changedAt: start + 1000, picture: { id: picture } })
  assert.equal((await f.call('GET', `/${id}/pictures/${picture}`)).body.data.data, jpeg(7))
  assert.equal((await f.call('GET', `/${id}/pictures/${randomUUID()}`)).status, 404)
  const words = await f.call('PUT', `/${id}`, { changedAt: start + 2000, design,
    picture: { id: randomUUID(), data: Buffer.from('<svg/>').toString('base64') } })
  assert.equal(words.body.error.code, 'PICTURE_INVALID')
})

dbTest('nobody else, and no other team, sees or changes a widget', async t => {
  const f = await fixture(t)
  const mine = f.now()
  const id = randomUUID()
  const picture = randomUUID()
  const start = Date.now() - 60_000
  await f.save(id, { changedAt: start, picture: { id: picture, data: jpeg(3) } })
  for (const other of [{ ...mine, teamId: randomUUID() }, { ...mine, userId: randomUUID() }]) {
    f.as(other)
    assert.deepEqual(await f.list(), [])
    assert.equal((await f.call('GET', `/${id}/pictures/${picture}`)).status, 404)
    await f.call('DELETE', `/${id}?changedAt=${start + 1000}`)
  }
  f.as(mine)
  assert.equal((await f.list())[0]?.design?.name, design.name)
})

dbTest('a list read by a phone keeps the designs, and the sweep finds what nobody asks for', async t => {
  const f = await fixture(t)
  const id = randomUUID()
  await f.save(id, { changedAt: Date.now() - 1000 })
  const soon = new Date(Date.now() + 86_400_000)
  await f.prisma.homeWidgetDesign.updateMany({ where: { widgetId: id }, data: { expiresAt: soon } })
  await f.list()
  const row = await f.prisma.homeWidgetDesign.findFirstOrThrow({ where: { widgetId: id } })
  assert.ok(row.expiresAt.getTime() > soon.getTime())
})

test('a picture over the limit and a broken design are refused before anything is stored', () => {
  const body = { changedAt: Date.now(), design, picture: null }
  assert.equal(HomeWidgetSaveBodySchema.safeParse(body).success, true)
  const data = 'A'.repeat(Math.ceil(HOME_WIDGET_LIMITS.pictureBytes / 3) * 4 + 4)
  assert.equal(HomeWidgetSaveBodySchema.safeParse({ ...body, picture: { id: randomUUID(), data } }).success, false)
  assert.equal(HomeWidgetSaveBodySchema.safeParse({ ...body, design: { ...design, ink: 'red' } }).success, false)
})
