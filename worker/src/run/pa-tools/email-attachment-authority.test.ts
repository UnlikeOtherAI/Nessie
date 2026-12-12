import assert from 'node:assert/strict'
import test from 'node:test'
import type { Attachment } from '@prisma/client'

import { admitAttachmentRead, type AttachmentReadContext } from './attachment-read-access.js'

const agent = '00000000-0000-4000-8000-000000000001'
const team = '00000000-0000-4000-8000-000000000002'
const file = { id: 'file', organizationId: 'org', uploaderId: null, messageId: null,
  knowledgePageId: null, emailMessageId: null, commsMessageId: null, taskId: null,
  executorCommandId: null } as Attachment

const fixture = (options: {
  receiptTeam?: string; toolImage?: boolean; portrait?: boolean; financeArtifact?: boolean
  financeReceipt?: boolean; financeStatement?: boolean
  emailAgent?: string; retired?: boolean; spam?: boolean; personal?: boolean
} = {}) => {
  const sources: unknown[] = []
  const context = {
    actorContext: { actor: { actorId: agent, actorType: 'agent' }, actionContext: {},
      tenant: { organizationId: 'org', teamId: team } },
    channel: { id: 'channel', organizationId: 'org', owningTeamId: team },
    consumedSources: { add: (source: unknown) => sources.push(source) },
    prisma: {
      toolImageAttachment: { count: async () => options.toolImage ? 1 : 0 },
      personalAssistantPortrait: { count: async () => options.portrait ? 1 : 0 },
      financeNativeArtifactOutput: { count: async ({ where }: { where: { attachmentId: string } }) =>
        options.financeArtifact && where.attachmentId === file.id ? 1 : 0 },
      financeCashReceipt: { count: async ({ where }: { where: { originalAttachmentId: string } }) =>
        options.financeReceipt && where.originalAttachmentId === file.id ? 1 : 0 },
      financeCashStatement: { count: async ({ where }: { where: { originalAttachmentId: string } }) =>
        options.financeStatement && where.originalAttachmentId === file.id ? 1 : 0 },
      dashboardDataset: { count: async () => 0 }, dashboardSourceMaterial: { count: async () => 0 },
      storageUsageEvent: { findFirst: async ({ where }: { where: { teamId: string; actorId: string } }) =>
        where.teamId === options.receiptTeam && where.actorId === agent ? { id: 'receipt' } : null },
      emailMessage: { findFirst: async ({ where }: { where: {
        organizationId: string; mailbox: { agentId: string; channel: { teamId: string }; retiredAt: null }
      } }) => where.organizationId === 'org' && where.mailbox.agentId === options.emailAgent
        && where.mailbox.channel.teamId === team && where.mailbox.retiredAt === null
        && !options.retired && !options.spam && !options.personal
        ? { conversationId: 'conversation' } : null },
    },
  } as unknown as AttachmentReadContext
  return { context, sources }
}

test('an autonomous agent can reuse its own pending export only within its receipt team', async () => {
  const own = fixture({ receiptTeam: team })
  await admitAttachmentRead(own.context, file)
  assert.deepEqual(own.sources, [{ scopeType: 'agent', scopeId: agent }])
  for (const options of [
    { receiptTeam: 'another-team' }, { receiptTeam: team, toolImage: true }, { receiptTeam: team, portrait: true },
    { receiptTeam: team, financeArtifact: true }, { receiptTeam: team, financeReceipt: true },
    { receiptTeam: team, financeStatement: true }, {},
  ]) {
    await assert.rejects(admitAttachmentRead(fixture(options).context, file), /not found/)
  }
})

test('hosted mailbox files require the same agent and team and stamp their conversation', async () => {
  const attachment = { ...file, emailMessageId: 'email' }
  const own = fixture({ emailAgent: agent })
  await admitAttachmentRead(own.context, attachment)
  assert.deepEqual(own.sources, [{ scopeType: 'email_conversation', scopeId: 'conversation' }])
  await assert.rejects(admitAttachmentRead(fixture({ emailAgent: 'other-agent' }).context, attachment), /not found/)
  const retired = fixture({ emailAgent: agent, retired: true })
  await assert.rejects(admitAttachmentRead(retired.context, attachment), /not found/)
})

test('an unattended actor cannot read Spam or another person’s personal mailbox attachment', async () => {
  for (const restricted of [{ spam: true }, { personal: true }]) {
    const f = fixture({ emailAgent: agent, ...restricted })
    await assert.rejects(admitAttachmentRead(f.context, { ...file, emailMessageId: 'email' }), /not found/)
  }
})
