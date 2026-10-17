import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { createConsumedSourceSink } from '../src/run/execute/disclosure-basis.js'
import { loadEmailConversationContext } from '../src/run/execute/email-conversation-context.js'
import type { RunContext } from '../src/run/execute/types.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

export const ORG = '00000000-0000-4000-8000-000000000001'
export const PROJECT = '00000000-0000-4000-8000-000000000002'
export const TEAM = '00000000-0000-4000-8000-000000000003'
export const CHANNEL = '00000000-0000-4000-8000-000000000004'
export const AGENT = '00000000-0000-4000-8000-000000000005'
export const MAILBOX = '00000000-0000-4000-8000-000000000006'
export const OWNER = '00000000-0000-4000-8000-000000000007'
export const CONVERSATION = '00000000-0000-4000-8000-000000000008'
/** A second correspondent's conversation in the same mailbox. */
export const OTHER_CONVERSATION = '00000000-0000-4000-8000-000000000009'

type Fake = {
  sendPolicy?: 'approval' | 'auto_reply' | 'auto'
  mailbox?: boolean
  sentInLastHour?: number
  liveOwner?: boolean
}

/** Two conversations with two different outside correspondents. */
const MAIL: Record<string, { subject: string; from: string; text: string }> = {
  [CONVERSATION]: {
    from: 'petra@example.com',
    subject: 'Invoice question',
    text: 'Which invoice did you mean?',
  },
  [OTHER_CONVERSATION]: {
    from: 'jan@example.org',
    subject: 'Refund for order 4471',
    text: 'My card ends 0142; please refund the duplicate charge.',
  },
}

/**
 * Every delegate the gate and the mail readers touch needs a stub here: the
 * client is cast, so a model this fake forgets is `undefined` at call time
 * rather than a type error.
 */
export const makePrisma = (fake: Fake = {}): PrismaClient =>
  ({
    $queryRaw: async () => Object.entries(MAIL).map(([id, mail]) => ({
      id, threadId: id, subject: mail.subject, snippet: mail.text, participants: [mail.from],
      lastMessageAt: new Date('2026-09-29T09:00:00.000Z'), createdAt: new Date('2026-09-29T09:00:00.000Z'),
      messageCount: 1, sourceMessageId: id, sourceVersion: 0, sourceText: mail.text,
    })),
    attachment: { findMany: async () => [] },
    agentMailbox: {
      findFirst: async () =>
        fake.mailbox === false
          ? null
          : {
            address: 'support@nessie.works',
            channelId: CHANNEL,
            displayName: 'Support',
            id: MAILBOX,
            agentId: AGENT,
            principalUserId: null,
            canSend: true,
            sendPolicy: fake.sendPolicy ?? 'approval',
          },
    },
    emailConversation: {
      findFirst: async ({ where }: { where: { id: string; mailboxId: string } }) => {
        const mail = where.mailboxId === MAILBOX ? MAIL[where.id] : undefined
        return mail
          ? {
            id: where.id,
            mailbox: { address: 'support@nessie.works', displayName: 'Support' },
            subject: mail.subject,
          }
          : null
      },
      findMany: async () =>
        Object.entries(MAIL).map(([id, mail]) => ({
          id,
          lastMessageAt: new Date('2026-09-29T09:00:00.000Z'),
          messageCount: 1,
          participants: [mail.from],
          subject: mail.subject,
        })),
      findUnique: async () => ({ subject: 'Invoice question' }),
    },
    emailMessage: {
      count: async () => fake.sentInLastHour ?? 0,
      findFirst: async () => ({
        ccAddresses: ['accounts@example.com'],
        fromAddress: 'petra@example.com',
        replyToAddress: null,
        toAddresses: ['support@nessie.works'],
      }),
      findMany: async ({ where }: { where: { conversationId: string } }) => {
        const mail = MAIL[where.conversationId]
        return mail
          ? [{
            id: where.conversationId,
            processingVersion: 0,
            ccAddresses: [],
            classification: null,
            deliveryState: null,
            direction: 'inbound',
            fromAddress: mail.from,
            fromName: null,
            occurredAt: new Date('2026-09-29T09:00:00.000Z'),
            subject: mail.subject,
            textBody: mail.text,
            toAddresses: ['support@nessie.works'],
          }]
          : []
      },
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      count: async () => (fake.liveOwner === false ? 0 : 1),
      findFirst: async () => fake.liveOwner === false ? null : { id: OWNER },
      findUnique: async () => fake.liveOwner === false ? null : { role: 'owner', deactivatedAt: null },
    },
    teamMember: {
      count: async () => 1,
      findUnique: async ({ where }: { where: { teamId_userId: { userId: string } } }) =>
        fake.liveOwner === false ? null : { userId: where.teamId_userId.userId },
    },
    agent: {
      findFirst: async () => ({ id: AGENT, organizationId: ORG, ownerUserId: OWNER,
        systemManaged: false, agentKind: 'shared', visibility: 'team', parentAgentId: null }),
      findUniqueOrThrow: async () => ({ agentKind: 'shared', name: 'Support' }),
      count: async () => 1,
    },
  }) as unknown as PrismaClient

/**
 * The mail tools resolve the deployment before they resolve the mailbox, so a
 * reader test needs the four variables that switch hosted mail on. Nothing is
 * dialled: reading goes to the store, never to SES.
 */
const MAIL_ENV = {
  NESSIE_EMAIL_DOMAIN: 'nessie.works',
  NESSIE_EMAIL_INBOUND_S3_BUCKET: 'inbound-mail',
  NESSIE_EMAIL_SES_REGION: 'eu-west-1',
  NESSIE_EMAIL_SNS_TOPIC_ARN: 'arn:aws:sns:eu-west-1:000000000000:inbound',
}
for (const [key, value] of Object.entries(MAIL_ENV)) process.env[key] ??= value

export const toolContext = (context: RunContext, prisma: PrismaClient): BuiltinToolRuntimeContext =>
  ({
    agentId: AGENT,
    channel: { id: CHANNEL, organizationId: ORG, owningTeamId: TEAM },
    actorContext: { actor: { actorType: 'user', actorId: OWNER },
      tenant: { organizationId: ORG, teamId: TEAM }, actionContext: {} },
    consumedSources: context.consumedSources,
    prisma,
    runContext: context,
  }) as unknown as BuiltinToolRuntimeContext

/** What a run woken by mail reads before its first turn: its own conversation. */
export const loadOwnConversation = async (prisma: PrismaClient, context: RunContext) => {
  const loaded = await loadEmailConversationContext(prisma, {
    agentId: AGENT,
    organizationId: ORG,
    teamId: TEAM,
    userId: OWNER,
    consumedSources: context.consumedSources,
    conversationId: CONVERSATION,
    mailboxId: MAILBOX,
  })
  assert.ok(loaded, 'the run’s own conversation loads')
}

export const scopeKeys = (scopes: ReadonlyArray<{ scopeId: string; scopeType: string }>) =>
  scopes.map((scope) => `${scope.scopeType}:${scope.scopeId}`)

export const makeContext = (overrides: Partial<RunContext> = {}): RunContext =>
  ({
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      executionMode: 'inference',
      id: AGENT,
      name: 'Support',
      ownerUserId: OWNER,
      parentAgentId: null,
      provider: 'openai',
      model: 'gpt-4o',
      systemPrompt: null,
      runLimits: null,
      visibility: 'team',
    },
    boundAgentIds: [AGENT],
    channel: {
      id: CHANNEL,
      organizationId: ORG,
      projectId: PROJECT,
      systemChannelType: 'agent_email',
      teamId: TEAM,
    },
    consumedSources: createConsumedSourceSink(),
    emailConversationId: CONVERSATION,
    emailMailboxId: MAILBOX,
    run: {
      createdAt: new Date(),
      id: 'run-1',
      principalUserId: null,
      replyPlacement: null,
      threadId: 'thread-1',
    },
    task: { id: 'task-1' },
    ...overrides,
  }) as unknown as RunContext
