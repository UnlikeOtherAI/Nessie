import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { MailComposeCardRecordSchema } from '@nessie/schemas'
import { ConnectedMailPresentationError } from '@nessie/team-admin'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

import { createCardPreviewRecorder } from '../execute/card-preview.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { postGmailDraftDoorway } from './gmail-tools.js'
import { runMailPresentTool, runMailboxComposeTool } from './mail-presentation.js'
import {
  appendMailPresentationReferences,
  mailPresentationReference,
} from './mail-presentation-reference.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { createMailboxReachDelegates } from './mailbox-reach.fixture.js'
import { runCardPostTool } from './cards.js'
import { runAgainstMailbox, useMailbox } from './mailbox-tool-access.js'
import { runMailboxSendTool } from './mailbox-tools.js'

const IDS = {
  account: '00000000-0000-4000-8000-000000000001',
  agent: '00000000-0000-4000-8000-000000000002',
  channel: '00000000-0000-4000-8000-000000000003',
  organization: '00000000-0000-4000-8000-000000000004',
  project: '00000000-0000-4000-8000-000000000005',
  run: '00000000-0000-4000-8000-000000000006',
  team: '00000000-0000-4000-8000-000000000007',
  thread: '00000000-0000-4000-8000-000000000008',
  user: '00000000-0000-4000-8000-000000000009',
  message: '00000000-0000-4000-8000-000000000010',
  draft: '00000000-0000-4000-8000-000000000011',
}

type CapturedCreate = { data: Record<string, unknown> }

const makeContext = (
  options: { access?: boolean; effectiveUser?: string | null; actorType?: 'agent' | 'user';
    systemManaged?: boolean; agentKind?: string; agentOwner?: string | null; grantIssuer?: string;
    gmailTeamId?: string } = {},
) => {
  const messageCreates: CapturedCreate[] = []
  const cardCreates: Array<{ data: { id?: string; spec: MailboxComposeCard;
    mailCompose?: Record<string, unknown> } }> = []
  const draftMessageUpdates: Array<{ where: { id: string }; data: { messageId: string } }> = []
  const events: Array<{ event: string; data: Record<string, unknown> }> = []
  const mailbox = { address: 'owner@example.test', createdByUserId: IDS.user, id: IDS.account,
    label: 'Private mail', ownerUserId: IDS.user, teamId: null,
    organizationId: IDS.organization, status: 'active' }
  const mailboxDelegates = createMailboxReachDelegates({
    agent: { id: IDS.agent, organizationId: IDS.organization,
      systemManaged: options.systemManaged ?? false, agentKind: options.agentKind ?? 'shared',
      delegationMode: 'act_as_requesting_user', ownerUserId: options.agentOwner ?? null },
    connections: () => [mailbox],
    grants: () => options.access === false ? [] : [{ connectionId: IDS.account,
      agentId: IDS.agent, grantedByUserId: options.grantIssuer ?? IDS.user }],
  })
  const prisma: PrismaClient = {
    $transaction: async (work: (tx: PrismaClient) => Promise<unknown>) => work(prisma),
    agentCard: { create: async (input: typeof cardCreates[number]) => {
      cardCreates.push(input); return { id: input.data.id ?? IDS.message }
    } },
    ...mailboxDelegates,
    operationReceipt: { findFirst: async (query: { where: Record<string, unknown> }) => {
      assert.equal(query.where.scopeKind, 'gmail_mailbox_agent_access')
      assert.equal(query.where.scopeId, IDS.account)
      assert.equal(query.where.operationKey, IDS.agent)
      assert.equal(query.where.inputHash, IDS.user)
      return options.access === false ? null : { scopeId: IDS.account }
    } },
    commsConnection: { findFirst: async (query: { where: Record<string, unknown> }) => {
      assert.deepEqual(query.where, { id: IDS.account, organizationId: IDS.organization,
        ownerUserId: IDS.user, provider: 'google', status: 'active', teamId: IDS.team })
      if (options.access === false) return null
      if (options.gmailTeamId && options.gmailTeamId !== query.where.teamId) return null
      return { id: IDS.account, ownerUserId: IDS.user, disabledCapabilities: [],
        grantedScopes: [...getGoogleCapability('gmail.compose').scopes] }
    } },
    gmailDraftAction: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        (where.id === IDS.message || where.id === IDS.draft) && where.connectionId === IDS.account
          && where.ownerUserId === IDS.user
          ? { id: where.id } : null,
      update: async (input: { where: { id: string }; data: { messageId: string } }) => {
        draftMessageUpdates.push(input)
      },
    },
    message: {
      update: async () => ({}),
      create: async (input: CapturedCreate) => {
        messageCreates.push(input)
        return {
          content: input.data.content,
          createdAt: new Date('2026-09-04T12:00:00.000Z'),
          id: IDS.message,
          role: input.data.role,
          threadId: input.data.threadId,
        }
      },
    },
    messageBasisScope: { createMany: async () => ({ count: 1 }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: { findFirst: async () => ({ id: IDS.user }) },
    teamMember: { findUnique: async () => ({ id: IDS.team }) },
    $queryRaw: async () => [{ id: IDS.account }],
    runBasisScope: { createMany: async () => ({ count: 1 }) },
  } as unknown as PrismaClient
  const consumedSources = createConsumedSourceSink()
  const effectiveUser = options.effectiveUser === undefined ? IDS.user : options.effectiveUser
  const context = {
    agentId: IDS.agent,
    agentKind: 'shared',
    actorContext: {
      actionContext: { requestId: IDS.run, ...(effectiveUser ? { effectiveUserId: effectiveUser } : {}) },
      actor: { actorId: IDS.user, actorType: options.actorType ?? 'user' },
      tenant: { organizationId: IDS.organization, teamId: IDS.team },
    },
    channel: {
      id: IDS.channel,
      organizationId: IDS.organization,
      owningTeamId: IDS.team,
      teamId: IDS.team,
    },
    consumedSources,
    prisma,
    realtimeTransport: {
      publishWs: async (_scopes: unknown, payload: { event: string; data: Record<string, unknown> }) => {
        events.push(payload)
      },
    },
    run: { id: IDS.run, messageId: IDS.message, threadId: IDS.thread },
    runContext: {
      agent: { id: IDS.agent },
      boundAgentIds: [IDS.agent],
      channel: {
        id: IDS.channel,
        organizationId: IDS.organization,
        projectId: IDS.project,
        owningTeamId: IDS.team,
        teamId: IDS.team,
      },
      consumedSources,
      run: { id: IDS.run, threadId: IDS.thread },
    },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { cardCreates, context, draftMessageUpdates, events, messageCreates }
}

test('a private mailbox requested in a shared room publishes only the restricted message signal', async () => {
  const { context, events, messageCreates } = makeContext()
  context.consumedSources!.openRequestedReads({ userId: IDS.user, messageId: IDS.message,
    scopeKeys: new Set([`user:${IDS.user}`]) })
  const result = await runMailPresentTool(context, {
    accountId: IDS.account,
    mode: 'thread',
    source: 'mailbox',
    threadId: 'provider-thread-7',
  })

  assert.deepEqual(context.consumedSources?.list(), [{ scopeId: IDS.user, scopeType: 'user' }])
  assert.deepEqual(messageCreates[0]?.data.metadata, {
    mailSurfaceDoorway: {
      accountId: IDS.account,
      mode: 'thread',
      source: 'mailbox',
      threadId: 'provider-thread-7',
    },
    postedByRunId: IDS.run,
  })
  assert.equal(events.length, 1)
  assert.equal(events[0]?.event, 'message.new')
  assert.equal(events[0]?.data.restricted, true)
  assert.equal('contentPreview' in (events[0]?.data ?? {}), false)
  assert.match(result.outputPreview, /\/mail\/mailbox\//)
  assert.equal(result.deliveredToConversation, true)
})

test('mail_present keeps a selected review list structural and bounded', async () => {
  const { context, messageCreates } = makeContext()
  await runMailPresentTool(context, {
    accountId: IDS.account,
    mode: 'account',
    source: 'mailbox',
    threadIds: ['provider-thread-1', 'provider-thread-2'],
  })
  assert.deepEqual(messageCreates[0]?.data.metadata, {
    mailSurfaceDoorway: {
      accountId: IDS.account,
      mode: 'account',
      source: 'mailbox',
      threadIds: ['provider-thread-1', 'provider-thread-2'],
    },
    postedByRunId: IDS.run,
  })
})

test('mail_present refuses a missing access row without revealing why it is unavailable', async () => {
  const { context, events, messageCreates } = makeContext({ access: false })
  await assert.rejects(
    runMailPresentTool(context, { accountId: IDS.account, mode: 'account', source: 'mailbox' }),
    /mail account is not available to you/,
  )
  assert.equal(messageCreates.length, 0)
  assert.equal(events.length, 0)
})

test('mail_present refuses when no effective user can receive the private doorway', async () => {
  const { context, events, messageCreates } = makeContext({
    actorType: 'agent',
    effectiveUser: null,
  })
  await assert.rejects(
    runMailPresentTool(context, { accountId: IDS.account, mode: 'account', source: 'mailbox' }),
    /person who is asking right now/,
  )
  assert.equal(messageCreates.length, 0)
  assert.equal(events.length, 0)
})

test('mail_present admits an explicitly granted owner PA and refuses stale or foreign system access', async () => {
  const options = { systemManaged: true, agentKind: 'personal_assistant' }
  const allowed = makeContext(options)
  await runMailPresentTool(allowed.context, { source: 'mailbox', accountId: IDS.account, mode: 'account' })
  assert.deepEqual(allowed.context.consumedSources?.list(), [{ scopeId: IDS.user, scopeType: 'user' }])
  for (const denied of [{ access: false }, { grantIssuer: 'previous-owner' }, { agentOwner: 'someone-else' },
    { agentKind: 'cto' }, { effectiveUser: 'someone-else' }]) {
    const fixture = makeContext({ ...options, ...denied })
    await assert.rejects(runMailPresentTool(fixture.context, {
      source: 'mailbox', accountId: IDS.account, mode: 'account',
    }), /mail account is not available to you/)
    assert.deepEqual(fixture.messageCreates, [], 'refused private access creates no doorway')
  }
})

type MailboxComposeCard = {
  actions: Array<{
    collectsValues?: boolean
    href?: string
    key: string
    label?: string
    style?: string
    submits: boolean
  }>
  blocks: Array<{ default?: string; key: string; maxLength?: number }>
}

test('mailbox_compose directly posts one canonical compose card and does not send', async () => {
  const { cardCreates, context, events, messageCreates } = makeContext()
  const result = await runMailboxComposeTool(context, {
    bcc: ['legal@example.test'],
    cc: ['accounting@example.test'],
    connectionId: IDS.account,
    subject: 'Tuesday delivery plan',
    text: 'Thanks — Tuesday works for us.',
    to: ['client@example.test'],
  })
  const output = JSON.parse(result.outputPreview) as {
    mailPresentation: { reviewUrl: string }
  }
  const card = cardCreates[0]!.data.spec
  assert.deepEqual(
    card.blocks.map((block) => block.key),
    ['to', 'cc', 'bcc', 'subject', 'body'],
  )
  assert.deepEqual(card.actions.map((action) => action.key), ['send', 'edit', 'cancel'])
  assert.deepEqual(card.actions.find((action) => action.key === 'edit'), {
    collectsValues: true,
    href: `/channels/inbox/mail/mailbox/${IDS.account}/compose`,
    key: 'edit',
    label: 'Edit',
    style: 'secondary',
    submits: false,
  })
  assert.equal(card.blocks.find((block) => block.key === 'body')?.maxLength, 100_000)
  assert.deepEqual(Object.fromEntries(card.blocks.map((block) => [block.key, block.default])), {
    bcc: 'legal@example.test', body: 'Thanks — Tuesday works for us.', cc: 'accounting@example.test',
    subject: 'Tuesday delivery plan', to: 'client@example.test',
  })
  assert.equal(output.mailPresentation.reviewUrl, `/channels/inbox/mail/mailbox/${IDS.account}/compose`)
  assert.equal(messageCreates.length, 1)
  assert.equal(events.length, 1)
  assert.equal(result.deliveredToConversation, true)
  assert.equal(result.pendingInput, undefined)
  assert.equal((card as unknown as { title: string }).title, 'Compose email')
  assert.deepEqual(cardCreates[0]!.data.mailCompose, { source: 'mailbox', accountId: IDS.account })
  assert.match(result.outputPreview, /Human Send authorizes and sends the edited email through Mail directly/)
})

test('ordinary Reply all derives recipients from the exact source and freezes the RFC header without sending', async () => {
  for (const source of ['mailbox', 'gmail'] as const) {
    const { cardCreates, context } = makeContext()
    const reply = source === 'mailbox' ? { inReplyToUid: 13, uidValidity: 7 }
      : { threadId: 'original-thread', replyMessageId: 'original-provider-message' }
    let reads = 0
    await runMailboxComposeTool(context, { source, accountId: IDS.account, replyAll: true,
      ...reply, text: 'The decision stays in this discussion.' }, { readReplySource: async (_context, args, accountId) => {
      assert.equal(accountId, IDS.account)
      assert.deepEqual(source === 'mailbox' ? [args.inReplyToUid, args.uidValidity]
        : [args.threadId, args.replyMessageId], source === 'mailbox' ? [13, 7]
        : ['original-thread', 'original-provider-message'])
      reads += 1
      return { address: 'owner@example.test', message: { from: 'Sender <sender@example.test>',
        to: ['Project <decisions@example.test>'], cc: ['OWNER@example.test', 'decisions@example.test', 'copy@example.test'],
        subject: 'Decisions', messageId: 'original@example.test' } }
    } })
    assert.equal(reads, 1)
    const card = cardCreates[0]!.data
    assert.equal(card.mailCompose?.inReplyTo, 'original@example.test')
    assert.deepEqual(Object.fromEntries(card.spec.blocks.map(block => [block.key, block.default])), {
      to: 'sender@example.test, decisions@example.test', cc: 'copy@example.test', bcc: '',
      subject: 'Re: Decisions', body: 'The decision stays in this discussion.',
    })
    assert.deepEqual(card.spec.actions.map(action => action.key), ['send', 'edit', 'cancel'])
  }
})

test('Reply all refuses missing exact source, arbitrary recipients and denied account before reading or posting', async () => {
  const input = { connectionId: IDS.account, replyAll: true, inReplyToUid: 13, uidValidity: 7 }
  const { context, cardCreates } = makeContext()
  let reads = 0
  const readReplySource = async () => { reads += 1; throw new Error('must not read') }
  for (const invalid of [{ ...input, uidValidity: undefined }, { ...input, to: ['other@example.test'] },
    { ...input, cc: ['other@example.test'] }, { ...input, bcc: ['hidden@example.test'] },
    { source: 'gmail', accountId: IDS.account, replyAll: true, threadId: 'thread' }]) {
    await assert.rejects(() => runMailboxComposeTool(context, invalid, { readReplySource }))
  }
  await assert.rejects(() => runMailboxComposeTool(makeContext({ access: false }).context, input,
    { readReplySource }), /not available to you/)
  assert.equal(reads, 0)
  assert.deepEqual(cardCreates, [])
  await assert.rejects(() => runMailboxComposeTool(context, { ...input, inReplyTo: 'wrong@example.test' }, {
    readReplySource: async () => ({ address: 'owner@example.test', message: {
      from: 'sender@example.test', to: [], cc: [], subject: 'Original', messageId: 'original@example.test',
    } }),
  }), /reply reference changed/)
  assert.deepEqual(cardCreates, [])
})

test('a non-INBOX compose keeps its exact folder and UID epoch in the canonical doorway and send reference', async () => {
  const { cardCreates, context } = makeContext()
  const result = await runMailboxComposeTool(context, {
    connectionId: IDS.account, folder: 'Recruiting', inReplyToUid: 13, uidValidity: 7,
    to: ['client@example.test'], subject: 'Re: Offer', text: 'Thanks.',
  })
  const output = JSON.parse(result.outputPreview)
  assert.equal(output.mailPresentation.folder, 'Recruiting')
  assert.equal(output.uidValidity, 7)
  assert.equal(output.inReplyToUid, 13)
  assert.deepEqual(cardCreates[0]!.data.mailCompose, {
    source: 'mailbox', accountId: IDS.account, folder: 'Recruiting', inReplyToUid: 13, uidValidity: 7,
  })
  assert.equal(cardCreates[0]!.data.spec.actions.find(action => action.key === 'edit')?.href,
    `/channels/inbox/mail/mailbox/${IDS.account}/compose?folder=Recruiting`)
  await assert.rejects(() => runMailboxComposeTool(context, {
    connectionId: IDS.account, folder: 'Recruiting', inReplyToUid: 13,
  }), /UIDVALIDITY/)
})

test('a Gmail compose binds only the entitled account and exact thread, without message content', async () => {
  const { cardCreates, context } = makeContext()
  await runMailboxComposeTool(context, { source: 'gmail', accountId: IDS.account, threadId: 'gmail-thread',
    to: ['client@example.test'], subject: 'Plan', text: 'Thanks.' })
  assert.deepEqual(cardCreates[0]!.data.mailCompose, {
    source: 'gmail', accountId: IDS.account, threadId: 'gmail-thread',
  })
  await assert.rejects(() => runMailboxComposeTool(context, {
    source: 'gmail', accountId: IDS.account, folder: 'INBOX', inReplyToUid: 13, uidValidity: 7,
  }), /Gmail uses accountId/)
})

test('Gmail compose refuses an account in another team before publishing a card', async () => {
  const { cardCreates, context, events, messageCreates } = makeContext({
    gmailTeamId: '00000000-0000-4000-8000-000000000012',
  })
  await assert.rejects(() => runMailboxComposeTool(context, {
    source: 'gmail', accountId: IDS.account, threadId: 'gmail-thread',
    to: ['client@example.test'], subject: 'Plan', text: 'Thanks.',
  }), /not available to you/)
  assert.deepEqual(cardCreates, [])
  assert.deepEqual(messageCreates, [])
  assert.deepEqual(events, [])
})

test('every UID reply requires its epoch, including default and case-insensitive INBOX', async () => {
  for (const folder of [undefined, 'INBOX', 'inbox', 'Recruiting']) {
    const { cardCreates, context, messageCreates } = makeContext()
    const reply = { connectionId: IDS.account, folder, inReplyToUid: 13,
      to: ['client@example.test'], subject: 'Plan', text: 'Thanks.' }
    await assert.rejects(() => runMailboxComposeTool(context, reply), /UIDVALIDITY/)
    await assert.rejects(() => runMailboxSendTool(context, reply), /UIDVALIDITY/)
    assert.equal(MailComposeCardRecordSchema.safeParse({ source: 'mailbox', accountId: IDS.account,
      folder, inReplyToUid: 13 }).success, false)
    assert.equal(messageCreates.length, 0, 'missing epoch must refuse before publishing a proposed reply')
    await runMailboxComposeTool(context, { ...reply, uidValidity: 7 })
    assert.deepEqual(cardCreates[0]!.data.mailCompose, { source: 'mailbox', accountId: IDS.account,
      ...(folder ? { folder } : {}), inReplyToUid: 13, uidValidity: 7 })
  }
})

test('RFC-only composition retains its exact header without requiring an IMAP UID epoch', async () => {
  const { cardCreates, context } = makeContext()
  await runMailboxComposeTool(context, { connectionId: IDS.account, inReplyTo: '<original@example.test>',
    to: ['client@example.test'], subject: 'Plan', text: 'Thanks.' })
  assert.deepEqual(cardCreates[0]!.data.mailCompose, {
    source: 'mailbox', accountId: IDS.account, inReplyTo: '<original@example.test>',
  })
})

test('card_post streams only safe display fields before reserving that same card in the message transaction', async () => {
  const { cardCreates, context } = makeContext()
  const frames: Array<{ cardId: string; phase: string; committed: boolean }> = []
  context.toolCallId = 'call-1'
  const recorder = createCardPreviewRecorder({ isRestricted: () => false, runId: IDS.run,
    publish: async (event) => {
      frames.push({ cardId: event.cardId, phase: event.preview.phase, committed: cardCreates.length > 0 })
    } })
  context.runContext!.cardPreviews = recorder
  await recorder.start(context.toolCallId)
  await runCardPostTool(context, { card: { schemaVersion: 1, title: 'Review estimates',
    blocks: [{ type: 'text', markdown: 'Three replies received.' }],
    actions: [{ key: 'ok', label: 'Done', style: 'primary', submits: false }] }, respondents: 'thread' })
  const cardId = cardCreates[0]!.data.id
  assert.ok(cardId)
  assert.deepEqual(frames, [
    { cardId, phase: 'preparing', committed: false },
    { cardId, phase: 'display', committed: false },
    { cardId, phase: 'closed', committed: true },
  ])
})

test('a rejected recipient closes the skeleton before any display fields or card row appear', async () => {
  const { cardCreates, context } = makeContext()
  const phases: string[] = []
  context.toolCallId = 'call-2'
  context.runContext!.cardPreviews = createCardPreviewRecorder({
    isRestricted: () => false, runId: IDS.run, publish: async (frame) => { phases.push(frame.preview.phase) },
  })
  await assert.rejects(runCardPostTool(context, { respondents: 'requester', card: {
    schemaVersion: 1, title: 'Review estimates', blocks: [{ type: 'text', markdown: 'Private draft.' }],
    actions: [{ key: 'ok', label: 'Done', style: 'primary', submits: false }],
  } }), /no requesting person/)
  assert.deepEqual(phases, ['preparing', 'closed'])
  assert.equal(cardCreates.length, 0)
})

test('generic model cards cannot acquire canonical mail send authority from tool input', async () => {
  const fixture = makeContext()
  await runMailboxComposeTool(fixture.context, { connectionId: IDS.account, to: ['client@example.test'],
    subject: 'Plan', text: 'Thanks.' })
  const { cardCreates, context, messageCreates } = makeContext()
  const card = fixture.cardCreates[0]!.data.spec
  await assert.rejects(() => runCardPostTool(context, { card,
    mailCompose: { source: 'mailbox', accountId: IDS.account } }), /Unrecognized key/)
  assert.equal(messageCreates.length, 0)
  await runCardPostTool(context, { card, wait: false })
  assert.equal(cardCreates[0]!.data.mailCompose, undefined)
})

test('a Gmail draft doorway stamps its owner basis and never publishes draft copy', async () => {
  const { context, draftMessageUpdates, events, messageCreates } = makeContext()
  const draftId = IDS.draft

  await postGmailDraftDoorway(context, {
    connectionId: IDS.account,
    contentFingerprint: 'fingerprint',
    id: draftId,
    ownerUserId: IDS.user,
    providerDraftId: 'google-draft',
    revision: 1,
    sendAfter: null,
    state: 'draft',
  })

  assert.deepEqual(context.consumedSources?.list(), [{ scopeId: IDS.user, scopeType: 'user' }])
  assert.equal(messageCreates[0]?.data.content, 'Draft ready. Open Mail to review and send it.')
  assert.deepEqual(messageCreates[0]?.data.metadata, {
    mailSurfaceDoorway: {
      accountId: IDS.account,
      draftId,
      mode: 'compose',
      source: 'gmail',
    },
    postedByRunId: IDS.run,
  })
  assert.deepEqual(draftMessageUpdates, [{
    data: { messageId: IDS.message },
    where: { id: draftId },
  }])
  assert.equal(events[0]?.data.restricted, true)
  assert.equal('contentPreview' in (events[0]?.data ?? {}), false)
})

test('mail presentation references carry canonical URLs but no mail copy', () => {
  const gmailRef = mailPresentationReference({
    accountId: IDS.account,
    mode: 'thread',
    source: 'gmail',
    threadId: 'gmail-thread',
  })
  const mailboxRef = mailPresentationReference({
    accountId: IDS.account,
    mode: 'account',
    source: 'mailbox',
  })
  const output = appendMailPresentationReferences('provider result', [gmailRef, mailboxRef])

  assert.deepEqual(JSON.parse(output.split('\n\n')[1] ?? '{}'), {
    mailPresentation: [{
      accountId: IDS.account,
      mode: 'thread',
      reviewUrl: `/channels/inbox/mail/gmail/${IDS.account}/threads/gmail-thread`,
      source: 'gmail',
      threadId: 'gmail-thread',
    }, {
      accountId: IDS.account,
      mode: 'account',
      reviewUrl: `/channels/inbox/mail/mailbox/${IDS.account}`,
      source: 'mailbox',
    }],
  })
  assert.equal(output.includes('subject'), false)
  assert.equal(output.includes('recipient'), false)
})


test('unattended mail_present holds only an authorized pointer until the completion decision', async () => {
  const { context, events, messageCreates } = makeContext()
  context.runContext!.mailAutomation = true
  const args = { accountId: IDS.account, mode: 'account' as const, source: 'mailbox' as const }
  const result = await runMailPresentTool(context, args)
  assert.deepEqual(context.runContext!.deferredMailDoorway?.pointer, args)
  assert.deepEqual(context.consumedSources?.list(), [{ scopeId: IDS.user, scopeType: 'user' }])
  assert.equal(messageCreates.length, 0)
  assert.equal(events.length, 0)
  assert.equal(result.deliveredToConversation, undefined)
  assert.equal(JSON.parse(result.outputPreview).delivery, 'deferred')
  assert.equal(JSON.parse(result.outputPreview).reviewUrl, `/channels/inbox/mail/mailbox/${IDS.account}`)
})


test('an unattended Gmail draft defers its doorway but keeps the useful draft visible at completion', async () => {
  const { context, events, messageCreates } = makeContext()
  context.runContext!.mailAutomation = true
  await postGmailDraftDoorway(context, {
    connectionId: IDS.account, contentFingerprint: 'fingerprint', id: IDS.message, ownerUserId: IDS.user,
    providerDraftId: 'provider-draft', revision: 1, sendAfter: null, state: 'draft',
  })
  assert.equal(context.runContext!.mailAutomationNeedsAttention, true)
  assert.deepEqual(context.runContext!.deferredMailDoorway?.pointer, {
    accountId: IDS.account, draftId: IDS.message, mode: 'compose', source: 'gmail',
  })
  assert.equal(messageCreates.length, 0)
  assert.equal(events.length, 0)
})

test('revoking Gmail while Reply all reads its source prevents the reply card from being posted', async () => {
  const options = { access: true }
  const { context, messageCreates, cardCreates, events } = makeContext(options)
  await assert.rejects(runMailboxComposeTool(context, {
    source: 'gmail', accountId: IDS.account, threadId: 'thread', replyMessageId: 'message',
    replyAll: true, text: 'Reply text',
  }, { readReplySource: async () => {
    options.access = false
    return { address: 'owner@example.test', message: {
      from: 'person@example.test', to: ['owner@example.test'], cc: [], subject: 'Hello',
      messageId: '<original@example.test>',
    } }
  } }), ConnectedMailPresentationError)
  assert.deepEqual([messageCreates, cardCreates, events], [[], [], []])
})

test('a private IMAP result is withheld when the owner revokes the agent during the provider read', async () => {
  const options = { access: true }
  const { context } = makeContext(options)
  const mailbox = await useMailbox(context, IDS.account)
  await assert.rejects(runAgainstMailbox(context, mailbox, async () => {
    options.access = false
    return 'private message'
  }), /mailbox/i)
})
