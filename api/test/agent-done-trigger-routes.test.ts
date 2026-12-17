import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { isAgentTriggerAccessibleToActor, resolveAgentTriggerHolder } from '@nessie/team-admin'
import { createAccountsHarness } from './accounts-harness.js'
import { registerTriggerReadRoutes } from '../src/routes/trigger-reads.js'

/**
 * An agent's trigger list is read in two parts: everything live at once, and
 * its done one-off schedules a page at a time, each with how its run ended.
 * Both parts, and the activity read beside the live one, stand behind the same
 * holder gate the whole list always had.
 */
const databaseTest = process.env.DATABASE_URL ? test : test.skip

type Row = { lastOutcome: string | null; trigger: { done?: boolean; id: string; name?: string } }

databaseTest('an agent\'s live triggers, its paged done one-offs and their outcomes come from three gated reads', async t => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma, (app, deps) => {
    registerTriggerReadRoutes(app, { ...deps,
      resolveAgentTriggerHolder: (actor, id) => resolveAgentTriggerHolder(prisma, actor, id),
      isTriggerAccessibleToActor: (actor, record) => record.agentId
        ? isAgentTriggerAccessibleToActor(prisma, actor, { agentId: record.agentId, id: record.id })
        : Promise.resolve(false),
    })
  })
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  h.as('admin')
  const agentId = h.ids.agentShared
  await prisma.agentBinding.create({ data: { agentId, channelId: h.ids.channel } })
  const thread = await prisma.thread.create({ data: { channelId: h.ids.channel } })
  const trigger = (name: string, day: number, extra: Record<string, unknown>) => prisma.agentTrigger.create({ data: {
    agentId, createdAt: new Date(Date.UTC(2026, 9, day)), name, targetChannelId: h.ids.channel,
    targetThreadId: thread.id, type: 'scheduled', ...extra,
  } })
  const live = await trigger('Weekday check', 1, {
    config: { cron: '0 9 * * 1-5' }, nextRunAt: new Date('2099-01-01T09:00:00.000Z'),
  })
  const succeeded = await trigger('Reminder that went out', 2, { config: { mode: 'once' } })
  const failed = await trigger('Reminder that failed', 3, { config: { mode: 'once' } })
  // The editor's one-off: no cron, stored turned off once it has run.
  const unrun = await trigger('Reminder with no run', 4, { config: { prompt: 'x' }, status: 'paused' })
  const run = (triggerId: string, status: 'completed' | 'failed') => prisma.run.create({ data: {
    agentId, finishedAt: new Date(), status, threadId: thread.id, triggerId,
  } })
  await run(succeeded.id, 'completed')
  await run(failed.id, 'failed')
  await run(live.id, 'completed')

  const base = `/api/v1/workflows/agents/${agentId}/triggers`
  const all = await h.app.inject({ method: 'GET', url: base })
  assert.equal(all.statusCode, 200, all.body)
  assert.equal(all.json().data.length, 4, 'with no state asked for, the list is every trigger')
  assert.deepEqual(
    all.json().data.filter((row: { done?: boolean }) => row.done).map((row: { id: string }) => row.id).sort(),
    [succeeded.id, failed.id, unrun.id].sort(),
    'the record itself says which are done',
  )

  const liveOnly = await h.app.inject({ method: 'GET', url: `${base}?state=live` })
  assert.equal(liveOnly.statusCode, 200, liveOnly.body)
  assert.deepEqual(liveOnly.json().data.map((row: { id: string }) => row.id), [live.id])

  const first = await h.app.inject({ method: 'GET', url: `${base}/done?limit=2` })
  assert.equal(first.statusCode, 200, first.body)
  const firstRows = first.json().data as Row[]
  assert.deepEqual(firstRows.map((row) => row.trigger.id), [unrun.id, failed.id], 'newest first')
  assert.deepEqual(firstRows.map((row) => row.lastOutcome), [null, 'failed'])
  assert.ok(firstRows.every((row) => row.trigger.done === true))
  assert.equal(first.json().meta.total, 3)
  assert.equal(first.json().meta.hasMore, true)

  const second = await h.app.inject({ method: 'GET',
    url: `${base}/done?limit=2&cursor=${encodeURIComponent(first.json().meta.nextCursor)}` })
  assert.equal(second.statusCode, 200, second.body)
  const secondRows = second.json().data as Row[]
  assert.deepEqual(secondRows.map((row) => [row.trigger.id, row.lastOutcome]), [[succeeded.id, 'completed']])
  assert.equal(second.json().meta.hasMore, false)

  const narrowed = await h.app.inject({ method: 'GET', url: `${base}/done?threadId=${h.ids.team}` })
  assert.equal(narrowed.statusCode, 200, narrowed.body)
  assert.deepEqual(narrowed.json().data, [], 'a conversation none of them posts to has none')

  const activity = await h.app.inject({ method: 'GET', url: `${base}/activity?state=live` })
  assert.equal(activity.statusCode, 200, activity.body)
  assert.deepEqual(activity.json().data.map((row: { triggerId: string }) => row.triggerId), [live.id],
    'the live activity read does not walk every done one-off')

  for (const url of [`${base}?state=done`, `${base}/done?limit=0`, `${base}/done?threadId=nope`]) {
    assert.equal((await h.app.inject({ method: 'GET', url })).statusCode, 400, `${url} is refused as malformed`)
  }

  // Anyone else reads, in every part, only what they set up themselves in a room they are in: the
  // DM person's Triggers tab. Someone else's source in that room, and theirs in a room they are not
  // in, stay out.
  const { member, owner } = h.ids.users
  const dm = await prisma.channel.create({ data: {
    label: 'dm', slug: `dm-${agentId.slice(0, 8)}`, organizationId: h.ids.organizationId, teamId: h.ids.team,
    projectId: (await prisma.channel.findUniqueOrThrow({ where: { id: h.ids.channel } })).projectId,
    visibility: 'private', members: { create: [{ userId: member }] },
  } })
  const dmThread = await prisma.thread.create({ data: { channelId: dm.id } })
  const setUp = (name: string, userId: string, channelId: string, threadId: string) => prisma.agentTrigger.create({
    data: { agentId, name, targetChannelId: channelId, targetThreadId: threadId, type: 'scheduled',
      config: { cron: '0 9 * * 1', authorizerOrigin: { userId } }, nextRunAt: new Date('2099-01-01T09:00:00.000Z') },
  })
  const theirs = await setUp('Member weekly', member, dm.id, dmThread.id)
  await setUp('Owner weekly in the DM', owner, dm.id, dmThread.id)
  await setUp('Member weekly elsewhere', member, h.ids.channel, thread.id)
  h.as('member')
  for (const url of [base, `${base}?state=live`]) {
    const own = await h.app.inject({ method: 'GET', url })
    assert.equal(own.statusCode, 200, `${url}: ${own.body}`)
    assert.deepEqual(own.json().data.map((row: { id: string }) => row.id), [theirs.id], url)
  }
  const done = await h.app.inject({ method: 'GET', url: `${base}/done` })
  assert.equal(done.statusCode, 200, done.body)
  assert.deepEqual(done.json().data, [], 'none of the done one-offs is theirs')
  h.as('admin')
  const everything = await h.app.inject({ method: 'GET', url: `${base}?state=live` })
  assert.equal(everything.json().data.length, 4, 'an admin still reads every live one')
})
