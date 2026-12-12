import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { loadReadableCard, presentAgentCard } from '../src/services/agent-cards.js'
import {
  appFor,
  cleanupWaitingCard,
  press,
  seedWaitingCard,
  type Published,
} from './agent-card-waiting-fixture.js'

/**
 * Pressing a card with a question of listed answers, through the real route
 * (docs/standards/agent-cards.md → "A question with listed answers is a
 * `choice`"): option values and the person's own words travel apart and are
 * stored apart, the response message names labels, an own answer passes the
 * same secret interception as an input, and a long textarea answer is no
 * longer cut off by the press body.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const SINGLE_SPEC = {
  schemaVersion: 1,
  title: 'Account code',
  blocks: [{
    type: 'choice',
    key: 'account',
    label: 'Which account should the drill go to?',
    mode: 'single',
    options: [
      { value: '429', label: 'Tools and equipment', description: 'Most likely: it is used in the workshop' },
      { value: '310', label: 'Cost of goods sold' },
    ],
  }],
  actions: [{ key: 'ok', label: 'OK', style: 'primary', submits: true }],
}

const withSeed = async (t: test.TestContext, spec?: object) => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, spec ? { spec } : {})
  const published: Published[] = []
  const app = appFor(prisma, seed, published)
  t.after(async () => {
    await app.close()
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  })
  return { app, prisma, seed }
}

const responseContent = async (prisma: PrismaClient, body: string) => {
  const responseMessageId = (JSON.parse(body) as { data: { responseMessageId: string } }).data.responseMessageId
  return (await prisma.message.findUniqueOrThrow({ where: { id: responseMessageId } })).content
}

runDatabaseTest('an unverified checkpoint leaves the choice card open and its resume available', async t => {
  const { app, prisma, seed } = await withSeed(t)
  const where = { runId: seed.run.id }
  await prisma.runCheckpoint.update({ where, data: { sources: [] } })
  const answer = () => press(app, seed, { actionKey: 'send', values: { expenses: ['ink'] } })
  const refused = await answer()
  assert.equal(refused.statusCode, 409, refused.body)
  const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })
  assert.equal(card.status, 'open')
  assert.equal(card.responseMessageId, null)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: seed.run.id } })).status, 'waiting_input')
  assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where })).consumedByRunId, null)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 0)
  await prisma.runCheckpoint.update({ where, data: { sources: { version: 1, links: [], investigationReceipts: [] } } })
  const accepted = await answer()
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: seed.run.id } }), 1)
})

runDatabaseTest('a multiple choice stores option values and own words apart, and reads as labels', async (t) => {
  const { app, prisma, seed } = await withSeed(t)
  const pressed = await press(app, seed, {
    actionKey: 'send', ownAnswers: { expenses: 'the van service' }, values: { expenses: ['drill', 'ink'] },
  })
  assert.equal(pressed.statusCode, 200, pressed.body)

  const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })
  assert.deepEqual(card.resolutionValues, { expenses: ['drill', 'ink'] })
  assert.deepEqual(card.resolutionOwnAnswers, { expenses: 'the van service' })
  assert.equal(
    await responseContent(prisma, pressed.body),
    'Send · Which are business expenses?: Makita drill — £189.00, Printer ink — £41.50, "the van service"',
  )

  const readable = await loadReadableCard(prisma, {
    cardId: seed.card.id, organizationId: seed.organization.id, teamId: seed.team.id, userId: seed.user.id,
  })
  assert.ok(readable)
  const view = await presentAgentCard(prisma, readable, seed.user.id, async () => new Map([[seed.user.id, 'asker']]))
  assert.equal(view?.postingRunId, card.runId)
  assert.deepEqual(view?.resolution?.values, { expenses: ['drill', 'ink'] })
  assert.deepEqual(view?.resolution?.ownAnswers, { expenses: 'the van service' })
  assert.equal(view?.chatAnswer, null)
})

runDatabaseTest('a single choice answers on its option alone, or on the person’s own words alone', async (t) => {
  const { app, prisma, seed } = await withSeed(t, SINGLE_SPEC)
  const quick = await press(app, seed, { actionKey: 'ok', values: { account: '429' } })
  assert.equal(quick.statusCode, 200, quick.body)
  assert.equal(await responseContent(prisma, quick.body), 'OK · Which account should the drill go to?: Tools and equipment')

  const { app: otherApp, prisma: otherPrisma, seed: other } = await withSeed(t, SINGLE_SPEC)
  const own = await press(otherApp, other, { actionKey: 'ok', ownAnswers: { account: 'Split it 50/50' } })
  assert.equal(own.statusCode, 200, own.body)
  const card = await otherPrisma.agentCard.findUniqueOrThrow({ where: { id: other.card.id } })
  assert.deepEqual(card.resolutionValues, {})
  assert.deepEqual(card.resolutionOwnAnswers, { account: 'Split it 50/50' })
})

runDatabaseTest('an unanswered choice is refused beside the form, naming the question', async (t) => {
  const { app, prisma, seed } = await withSeed(t)
  const refused = await press(app, seed, { actionKey: 'send', values: { expenses: [] } })
  assert.equal(refused.statusCode, 422, refused.body)
  const error = (refused.json() as { error: { code: string; message: string; fieldKeys?: string[] } }).error
  assert.equal(error.code, 'CARD_INVALID_VALUES')
  assert.match(error.message, /Please fill in: Which are business expenses\?/)
  assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })).status, 'open')
})

runDatabaseTest('a credential typed as an own answer is intercepted, and the card stays open', async (t) => {
  const { app, prisma, seed } = await withSeed(t)
  const refused = await press(app, seed, {
    actionKey: 'send',
    ownAnswers: { expenses: 'key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  })
  assert.equal(refused.statusCode, 422, refused.body)
  assert.equal((refused.json() as { error: { code: string } }).error.code, 'SECRET_INTERCEPTED')
  const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })
  assert.equal(card.status, 'open')
  assert.equal(card.resolutionOwnAnswers, null)
})

runDatabaseTest('a 20,000-character textarea answer is accepted end to end', async (t) => {
  const body = 'Line items as agreed with the accountant. '.repeat(500).slice(0, 20_000)
  assert.equal(body.length, 20_000)
  const { app, prisma, seed } = await withSeed(t, {
    schemaVersion: 1,
    title: 'Draft the cover letter',
    blocks: [{ type: 'input', key: 'letter', label: 'Letter', input: 'textarea', maxLength: 100_000, required: true }],
    actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
  })
  const pressed = await press(app, seed, { actionKey: 'send', values: { letter: body } })
  assert.equal(pressed.statusCode, 200, pressed.body)
  const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: seed.card.id } })
  assert.equal((card.resolutionValues as { letter: string }).letter, body.trim())
  assert.ok((await responseContent(prisma, pressed.body)).endsWith(body.trim()))
})
