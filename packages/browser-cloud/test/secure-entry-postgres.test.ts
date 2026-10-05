import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import type { BrowserbaseClient } from '../src/browserbase-client.js'
import {
  deleteSpentSecureEntries,
  documentHoldsSecureEntry,
  loadSecureEntryScrub,
  recordSecureEntryFailure,
  sealSecureEntry,
  SECURE_ENTRY_MASK,
  takeSecureEntryForFill,
} from '../src/secure-entry.js'
import { releaseCloudBrowser, releaseCloudBrowserSession, type CloudBrowserDeps } from '../src/session-lifecycle.js'

/**
 * A secure entry's life in the database
 * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md): claimed
 * once for one session and opened by the fill, opened again only by that
 * session's scrub, burned on its third failed check, and deleted with the
 * session it was entered into, at its deadline when never used, and by the
 * sweep when its session ended some other way.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const RING = { activeVersion: 'secure-entry-db', keys: { 'secure-entry-db': 'secure-entry-db-root-material' } }

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `secure-entry ${suffix}` } })
  const owner = await prisma.user.create({ data: { displayName: 'Owner', email: `secure-entry-${suffix}@example.com` } })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `c-${suffix}`, slug: `c-${suffix.slice(0, 8)}`,
      organizationId: organization.id, projectId: project.id, teamId: team.id,
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'general' } })
  const agent = await prisma.agent.create({
    data: { name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id },
  })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: thread.id } })
  const connection = await prisma.cloudBrowserConnection.create({
    data: {
      organizationId: organization.id, scope: 'organization', projectId: 'company',
      apiKeyRef: `secret_browserbase_${suffix}`, createdByUserId: owner.id,
    },
  })
  const store = await prisma.agentBrowser.create({
    data: {
      browserbaseContextId: `ctx-${suffix}`, connectionId: connection.id, kind: 'team',
      organizationId: organization.id, teamId: team.id,
    },
  })
  // Each its own throwaway browser: a store holds one live browser, and the
  // entry rules below never ask which store a session rides.
  const liveSession = async () => {
    const browser = await prisma.cloudBrowser.create({
      data: {
        organizationId: organization.id, connectionId: connection.id, agentBrowserId: null,
        sessionKind: 'private', status: 'active', browserbaseSessionId: `bb-${randomUUID()}`,
        expiresAt: new Date(Date.now() + 60_000),
      },
    })
    return prisma.cloudBrowserSession.create({
      data: {
        organizationId: organization.id, browserId: browser.id, runId: null, agentId: agent.id,
        threadId: thread.id, requestedByUserId: owner.id, sessionKind: 'private', status: 'active',
        expiresAt: new Date(Date.now() + 60_000),
      },
    })
  }
  /** As the press writes it: a card, and the sealed value beside it. */
  const entry = async (value: string, input: { expiresAt?: Date } = {}) => {
    const message = await prisma.message.create({
      data: { agentId: agent.id, content: 'Password for shop.example', role: 'assistant', threadId: thread.id },
    })
    const card = await prisma.agentCard.create({
      data: {
        agentId: agent.id, channelId: channel.id, messageId: message.id, organizationId: organization.id,
        respondentUserIds: [owner.id], runId: run.id, spec: { schemaVersion: 1 }, threadId: thread.id,
      },
    })
    const sealed = sealSecureEntry(RING, value)
    return prisma.browserSecretFill.create({
      data: {
        organizationId: organization.id, cardId: card.id, agentId: agent.id, agentBrowserId: store.id,
        requestedByUserId: owner.id, origin: 'https://shop.example', sealedValue: sealed.sealedValue,
        keyVersion: sealed.keyVersion, expiresAt: input.expiresAt ?? new Date(Date.now() + 15 * 60_000),
      },
    })
  }
  const cleanup = async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
  }
  return { cleanup, entry, liveSession, organization }
}

/** A provider stop that always succeeds, so a release runs to the end without Browserbase. */
const deps = (prisma: PrismaClient): CloudBrowserDeps => ({
  prisma,
  resolveSecret: async () => 'bb-key',
  clientFactory: (): BrowserbaseClient => ({
    createSession: async () => { throw new Error('no browser is opened here') },
    endSession: async () => undefined,
    liveView: async () => { throw new Error('no live view here') },
    createContext: async () => ({ id: 'ctx' }),
    deleteContext: async () => undefined,
  }),
})

runDatabaseTest('an entry is claimed once, for one session, and only that session’s scrub opens it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const canary = `Canary-${randomUUID()}`
  const row = await s.entry(canary)
  const session = await s.liveSession()
  const other = await s.liveSession()

  // Nothing was entered yet: the scrub has nothing to mask.
  const before = await loadSecureEntryScrub(prisma, { encryptionSecret: RING, sessionIds: [session.id] })
  assert.equal(before(canary), canary)

  const [first, second] = await Promise.all([
    takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: row.id, loaderId: 'L1', sessionId: session.id }),
    takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: row.id, loaderId: 'L1', sessionId: other.id }),
  ])
  assert.deepEqual([first, second].filter((value) => value === canary).length, 1, 'one claim wins')
  assert.ok([first, second].includes(null))
  const claimed = await prisma.browserSecretFill.findUniqueOrThrow({ where: { id: row.id } })
  assert.ok(claimed.consumedAt)
  assert.equal(claimed.consumedLoaderId, 'L1')

  const winner = claimed.consumedSessionId!
  const loser = winner === session.id ? other.id : session.id
  const scrub = await loadSecureEntryScrub(prisma, { encryptionSecret: RING, sessionIds: [winner] })
  assert.equal(scrub(`?password=${canary}`), `?password=${SECURE_ENTRY_MASK}`)
  const elsewhere = await loadSecureEntryScrub(prisma, { encryptionSecret: RING, sessionIds: [loser] })
  assert.equal(elsewhere(canary), canary, 'another session holds no entry')
  assert.equal(await documentHoldsSecureEntry(prisma, { loaderId: 'L1', sessionId: winner }), true)
  assert.equal(await documentHoldsSecureEntry(prisma, { loaderId: 'L2', sessionId: winner }), false, 'the tab moved on')

  // Used once: a second claim gets nothing.
  assert.equal(
    await takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: row.id, loaderId: 'L1', sessionId: winner }),
    null,
  )
})

runDatabaseTest('three failed checks burn an entry, and a burned or expired entry cannot be claimed', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const row = await s.entry(`Canary-${randomUUID()}`)
  assert.equal(await recordSecureEntryFailure(prisma, row.id), false)
  assert.equal(await recordSecureEntryFailure(prisma, row.id), false)
  assert.equal((await prisma.browserSecretFill.findUniqueOrThrow({ where: { id: row.id } })).attempts, 2)
  assert.equal(await recordSecureEntryFailure(prisma, row.id), true, 'the third burns it')
  assert.equal(await prisma.browserSecretFill.count({ where: { id: row.id } }), 0)

  const expired = await s.entry(`Canary-${randomUUID()}`, { expiresAt: new Date(Date.now() - 1_000) })
  const session = await s.liveSession()
  assert.equal(
    await takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: expired.id, loaderId: 'L', sessionId: session.id }),
    null,
  )
})

runDatabaseTest('an entry goes with the session it was entered into, whichever way the session ends', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))

  // The owner leaves: its release deletes what was entered into it.
  const leaving = await s.liveSession()
  const left = await s.entry(`Canary-${randomUUID()}`)
  await takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: left.id, loaderId: 'L', sessionId: leaving.id })
  assert.equal(await releaseCloudBrowserSession(deps(prisma), { sessionId: leaving.id, releasedBy: 'tool' }), true)
  assert.equal(await prisma.browserSecretFill.count({ where: { id: left.id } }), 0)

  // The browser is stopped outright (the reaper): every owner's entries go.
  const reaped = await s.liveSession()
  const reapedEntry = await s.entry(`Canary-${randomUUID()}`)
  await takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: reapedEntry.id, loaderId: 'L', sessionId: reaped.id })
  assert.equal(await releaseCloudBrowser(deps(prisma), { browserId: reaped.browserId, releasedBy: 'reaper' }), true)
  assert.equal(await prisma.browserSecretFill.count({ where: { id: reapedEntry.id } }), 0)
})

runDatabaseTest('the sweep deletes an unused entry at its deadline and an entry whose session ended', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const waiting = await s.entry(`Canary-${randomUUID()}`)
  const lapsed = await s.entry(`Canary-${randomUUID()}`, { expiresAt: new Date(Date.now() - 1_000) })
  const live = await s.liveSession()
  const inUse = await s.entry(`Canary-${randomUUID()}`)
  await takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: inUse.id, loaderId: 'L', sessionId: live.id })
  const gone = await s.liveSession()
  const stranded = await s.entry(`Canary-${randomUUID()}`)
  await takeSecureEntryForFill(prisma, { encryptionSecret: RING, fillId: stranded.id, loaderId: 'L', sessionId: gone.id })
  // Ended without the release that would have deleted it.
  await prisma.cloudBrowserSession.update({ where: { id: gone.id }, data: { status: 'released', endedAt: new Date() } })

  await deleteSpentSecureEntries(prisma)

  const left = (await prisma.browserSecretFill.findMany({
    where: { organizationId: s.organization.id }, select: { id: true },
  })).map((row) => row.id).sort()
  assert.deepEqual(left, [waiting.id, inUse.id].sort(), 'still waiting, and still in a live session, stay')
  assert.equal([lapsed.id, stranded.id].some((id) => left.includes(id)), false)
})
