import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createFileService, getStorage } from '@nessie/runtime'
import { sendDraftForUser } from '@nessie/team-admin'
import Fastify from 'fastify'
import { resolveGmailUndoWindowMs } from '../src/config/gmail-undo-window.js'
import { registerGmailDraftRoutes } from '../src/routes/gmail-drafts.js'
import type { GmailDraftRouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const draftId = '33333333-3333-4333-8333-333333333333'
const connectionId = '44444444-4444-4444-8444-444444444444'

databaseTest('successful Gmail Send route passes its resolved hold to the send adapter', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `gmail-undo-${randomUUID()}` } })
  const actorContext: AuthorizedActionContext = {
    actionContext: { requestId: randomUUID() },
    actor: { actorId: randomUUID(), actorType: 'user', roles: ['member'] },
    tenant: { organizationId: organization.id },
  }
  const observed: (number | undefined)[] = []
  const sendGmailDraft: typeof sendDraftForUser = async (_client, input) => {
    observed.push(input.holdMs)
    const sendAfter = new Date('2026-10-16T10:00:15.000Z')
    return {
      status: 'held', sendAfter,
      action: { id: input.draftActionId, providerDraftId: null, revision: 1, state: 'sending',
        contentFingerprint: 'fingerprint', connectionId, ownerUserId: actorContext.actor.actorId, sendAfter },
    }
  }
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })

  for (const [configured, body, expected] of [
    [resolveGmailUndoWindowMs({}), {}, 15_000],
    [resolveGmailUndoWindowMs({ NESSIE_GMAIL_UNDO_WINDOW_MS: '23000' }), {}, 23_000],
    [resolveGmailUndoWindowMs({ NESSIE_GMAIL_UNDO_WINDOW_MS: '0' }), {}, 0],
    [resolveGmailUndoWindowMs({ NESSIE_GMAIL_UNDO_WINDOW_MS: '23000' }), { immediate: true }, undefined],
  ] as const) {
    const app = Fastify()
    const deps: GmailDraftRouteDeps = {
      allowedCorsOrigins: new Set(), config: { mode: 'hosted' }, encryptionKeyRing: 'test-key',
      fileService: createFileService({ maxUploadBytes: 1024,
        prisma, storage: getStorage({ localPath: `/tmp/gmail-undo-${randomUUID()}`, provider: 'filesystem' }) }),
      gmailUndoWindowMs: configured, isJsonContentType: () => true,
      parseHeaderValue: (value) => typeof value === 'string' ? value : null,
      prisma, requireActorContext: () => actorContext, requireUserActor: () => true, sendGmailDraft,
    }
    registerGmailDraftRoutes(app, deps)
    try {
      const response = await app.inject({ method: 'POST', url: `/api/gmail/drafts/${draftId}/send`, payload: body })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.status, 'sending')
      assert.equal(observed.at(-1), expected)
    } finally {
      await app.close()
    }
  }
  assert.deepEqual(observed, [15_000, 23_000, 0, undefined])
})
