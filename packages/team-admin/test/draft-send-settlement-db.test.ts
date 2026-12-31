import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { visibleUserAlertWhere } from '@nessie/db'

import { readDraftDelivery } from '../src/draft-delivery.js'
import { dispatchClaimedDraft, resolveStaleGmailDispatches, sendDraftForUser, undoHeldSend } from '../src/gmail-drafts.js'
import {
  dispatchClaimedMicrosoftDraft, resolveStaleMicrosoftDispatches, sendMicrosoftDraftForUser, undoHeldMicrosoftSend,
} from '../src/microsoft-drafts.js'
import { draftFingerprint, type MicrosoftDraftContent } from '../src/microsoft-draft-record.js'
import { fingerprintDraft } from '../src/gmail-draft-fingerprint.js'
import { dbTest, later, SECRET, withMailbox, type MailboxContext } from './mailbox-fixture.js'

/**
 * A held Gmail or Outlook send that does not leave
 * (docs/standards/connected-mailboxes/delivery.md): both go back to being a
 * draft, so the row has to say why, and the sender's bell has to say so.
 */

type Provider = { status: number; words: string; sends: number; whileSending?: () => Promise<unknown> }

const message = (words: string): MicrosoftDraftContent => ({
  to: ['ada@example.org'], cc: [], bcc: [], subject: 'Quote', body: words, bodyFormat: 'text', threadId: 'thread-1', attachments: [],
})

/** Gmail and Graph as far as a send goes: the draft is read, then its message is sent. */
const answer = (provider: Provider, url: string, method: string): { status: number; body: unknown } => {
  if (method === 'POST') {
    provider.sends += 1
    return { status: provider.status, body: { id: 'sent-1', threadId: 'thread-1' } }
  }
  if (provider.status !== 200) return { status: provider.status, body: { error: { message: 'no' } } }
  if (url.includes('/attachments')) return { status: 200, body: { value: [] } }
  if (url.includes('graph.microsoft.com')) return { status: 200, body: { isDraft: true, conversationId: 'thread-1',
    subject: 'Quote', body: { contentType: 'text', content: provider.words },
    toRecipients: [{ emailAddress: { address: 'ada@example.org' } }], ccRecipients: [], bccRecipients: [] } }
  return { status: 200, body: { id: 'draft-1', message: { id: 'message-1', threadId: 'thread-1', payload: {
    headers: [{ name: 'To', value: 'ada@example.org' }, { name: 'Subject', value: 'Quote' }],
    mimeType: 'text/plain', body: { data: Buffer.from(provider.words).toString('base64url') } } } } }
}

const SOURCES = {
  gmail: {
    provider: 'google', scopes: ['https://www.googleapis.com/auth/gmail.compose'],
    fingerprint: fingerprintDraft({ to: ['ada@example.org'], subject: 'Quote', body: 'Hello', threadId: 'thread-1', attachmentIds: [] }),
    rows: (prisma: PrismaClient) => prisma.gmailDraftAction,
    send: sendDraftForUser, dispatch: dispatchClaimedDraft, undo: undoHeldSend, sweepStale: resolveStaleGmailDispatches,
  },
  microsoft: {
    provider: 'microsoft', scopes: ['Mail.ReadWrite', 'Mail.Send'],
    fingerprint: draftFingerprint('requested', message('Hello')),
    rows: (prisma: PrismaClient) => prisma.microsoftDraftAction as unknown as PrismaClient['gmailDraftAction'],
    send: sendMicrosoftDraftForUser, dispatch: dispatchClaimedMicrosoftDraft,
    undo: undoHeldMicrosoftSend as unknown as typeof undoHeldSend, sweepStale: resolveStaleMicrosoftDispatches,
  },
} as const

const START = new Date('2026-12-30T10:00:00.000Z')

const heldDraft = async (context: MailboxContext, source: keyof typeof SOURCES) => {
  const { prisma, actor } = context
  const kind = SOURCES[source]
  const { id: connectionId } = await prisma.commsConnection.create({ data: {
    organizationId: actor.organizationId, teamId: actor.teamId, ownerUserId: actor.userId, provider: kind.provider,
    externalTenantId: 'example.org', externalUserId: 'office@example.org', status: 'active', grantedScopes: [...kind.scopes],
    credential: { create: { accessTokenCiphertext: sealSecret(SECRET, 'access-token', AT_REST_SECRET_PURPOSE.commsCredential),
      scopeHash: 'scopes', expiresAt: new Date('2999-01-01T00:00:00.000Z') } },
  } })
  const { id } = await kind.rows(prisma).create({ data: {
    organizationId: actor.organizationId, ownerUserId: actor.userId, connectionId, providerDraftId: 'draft-1',
    clientRequestId: randomUUID(), providerThreadId: 'thread-1', contentFingerprint: kind.fingerprint, state: 'draft',
  } })
  const provider: Provider = { status: 200, words: 'Hello', sends: 0 }
  const depsAt = (now: Date) => ({ encryptionSecret: SECRET, now: () => now,
    fetchImpl: (async (url: string, init?: { method?: string }) => {
      const { status, body } = answer(provider, String(url), init?.method ?? 'GET')
      if (init?.method === 'POST') await provider.whileSending?.()
      return new Response(status === 202 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    }) as never })
  const person = { organizationId: actor.organizationId, userId: actor.userId, draftActionId: id }
  const send = (now = START, holdMs = 15_000) =>
    kind.send(prisma, { ...person, teamId: actor.teamId, holdMs }, depsAt(now))
  assert.equal((await send()).status, 'held')
  return {
    connectionId, id, provider, send,
    row: () => kind.rows(prisma).findUniqueOrThrow({ where: { id } }),
    dispatch: async (seconds: number, database = prisma) => {
      await kind.dispatch(database, id, depsAt(later(START, seconds))).catch(() => undefined)
    },
    sweepStale: (seconds: number) => kind.sweepStale(prisma, { now: () => later(START, seconds) }),
    undo: (seconds: number) => source === 'gmail'
      ? undoHeldSend(prisma, person, { now: () => later(START, seconds) })
      : undoHeldMicrosoftSend(prisma, { ...person, now: later(START, seconds) }),
    delivery: async () => {
      const { delivery } = await readDraftDelivery(prisma, actor, source, connectionId, { actionId: id })
      return [delivery.state, delivery.final, delivery.reason]
    },
    bell: async (userId = actor.userId, teamId: string | undefined = actor.teamId) =>
      (await prisma.userAlert.findMany({
        where: visibleUserAlertWhere({ organizationId: actor.organizationId, teamId, userId }),
        orderBy: { createdAt: 'asc' } })).map(({ metadata }) => metadata),
  }
}

for (const source of ['gmail', 'microsoft'] as const) {
  dbTest(`${source}: a held send whose draft was changed says so, in its status and in the bell`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      email.provider.words = 'Changed in the mail app'
      await email.dispatch(16)
      assert.deepEqual([email.provider.sends, await email.delivery()], [0, ['not_sent', true, 'draft_changed']])
      assert.deepEqual(await email.bell(), [{ outcome: 'not_sent', source, accountId: email.connectionId,
        account: 'office@example.org', recipient: 'ada@example.org', reason: 'draft_changed' }])
      assert.deepEqual(await email.bell(context.colleague), [], 'it is its sender’s alone')
      assert.deepEqual(await email.bell(context.actor.userId, randomUUID()), [], 'and that team’s')
      // Sent again and stopped again, it is news again.
      email.provider.words = 'Hello'
      assert.equal((await email.send(later(START, 60))).status, 'held')
      assert.deepEqual(await email.delivery(), ['held', false, null])
      email.provider.words = 'Changed once more'
      await email.dispatch(76)
      assert.equal((await email.bell()).length, 2)
    })
  })

  dbTest(`${source}: a provider that cannot be read right now is asked again before the sender is told`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      email.provider.status = 503
      await email.dispatch(16)
      assert.deepEqual([await email.delivery(), await email.bell()], [['held', false, null], []])
      assert.equal((await email.row()).sendAfter! > later(START, 16), true)
      email.provider.status = source === 'gmail' ? 200 : 200
      await email.dispatch(47)
      assert.deepEqual([(await email.delivery())[0], email.provider.sends], ['sent', 1])
      const { failedAt, failureReason } = await email.row()
      assert.deepEqual([failedAt, failureReason], [null, null])
    })
  })

  dbTest(`${source}: a provider that stays away is given up, and the sender told`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      email.provider.status = 503
      for (const seconds of [16, 47, 78, 109]) await email.dispatch(seconds)
      assert.deepEqual([await email.delivery(), await email.bell()], [['held', false, null], []])
      await email.dispatch(140)
      assert.deepEqual([await email.delivery(), email.provider.sends], [['not_sent', true, 'server_unreachable'], 0])
      assert.equal((await email.bell()).length, 1)
    })
  })

  dbTest(`${source}: an account that has to sign in again is the reason given`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      await context.prisma.commsConnection.update({ where: { id: email.connectionId }, data: { status: 'needs_reauthorization' } })
      await email.dispatch(16)
      assert.deepEqual(await email.delivery(), ['not_sent', true, 'sign_in'])
      assert.equal((await email.bell()).length, 1)
    })
  })

  dbTest(`${source}: a send the provider confirms after the claim was given up is a sent one`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      email.provider.whileSending = async () => {
        await email.sweepStale(200)
        assert.deepEqual([(await email.delivery())[0], (await email.bell()).length], ['unknown', 1])
      }
      await email.dispatch(16)
      assert.deepEqual([(await email.delivery())[0], await email.bell(), email.provider.sends], ['sent', [], 1])
      assert.ok((await email.row()).sentMessageId)
    })
  })

  dbTest(`${source}: a send that ends unknown tells its sender, also when the worker died`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      // The worker dies between asking the provider and writing down the answer.
      await context.prisma.$transaction([])
      await email.dispatch(16, context.prisma.$extends({ query: { $allModels: { updateMany: async ({ args, query }) => {
        const state = (args.data as { state?: string }).state
        if (state === 'sent' || state === 'delivery_unknown') throw new Error('the database went away')
        return query(args)
      } } } }) as unknown as PrismaClient)
      assert.deepEqual([(await email.delivery())[0], email.provider.sends], ['sending', 1])
      await email.sweepStale(16 + 121)
      assert.deepEqual([(await email.delivery())[0], await email.bell()], ['unknown', [{ outcome: 'unknown', source,
        accountId: email.connectionId, account: 'office@example.org', recipient: null, reason: null }]])
    })
  })

  dbTest(`${source}: an undone send says cancelled until it is sent again`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      await email.undo(5)
      assert.deepEqual([await email.delivery(), await email.bell()], [['cancelled', true, null], []])
      assert.equal((await email.send(later(START, 30))).status, 'held')
      assert.deepEqual(await email.delivery(), ['held', false, null])
    })
  })

  dbTest(`${source}: a draft whose creation was never confirmed was certainly not sent`, async () => {
    await withMailbox(false, async (context) => {
      const email = await heldDraft(context, source)
      await SOURCES[source].rows(context.prisma).update({ where: { id: email.id },
        data: { state: 'creating', providerDraftId: null, claimedAt: START, sendAfter: null } })
      await email.sweepStale(200)
      assert.deepEqual([(await email.delivery())[0], await email.bell()], ['not_sent', []])
    })
  })
}
