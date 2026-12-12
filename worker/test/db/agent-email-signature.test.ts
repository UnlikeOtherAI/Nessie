import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { parseInboundEmail, type AgentMailConfig, type AgentMailTransport } from '@nessie/agent-mail'
import { DEFAULT_AGENT_SIGNATURE_SUBTITLE, writeMailboxSignatureSettings } from '@nessie/team-admin'

import { signHostedEmailDraft } from '../../src/control/agent-email/hosted-signature.js'
import { dispatchQueuedEmail, queueOutboundEmail } from '../../src/control/agent-email/outbound.js'
import { runDatabaseTest } from './support.js'

/*
 * The company signature on a hosted agent mailbox (docs/standards/email-signatures.md):
 * signed once when the draft is frozen, so the frozen text the approver reads,
 * the queued row and the delivered MIME are the same bytes, and a template
 * edit after the freeze changes none of them.
 */

const config: AgentMailConfig = {
  customDomains: false, domain: 'nessie.works', inboundBucket: 'mail', inboundPrefix: '',
  inboundRetentionDays: 30, maxInboundBytes: 25 * 1024 * 1024, maxSendsPerHour: 10,
  sesRegion: 'eu-west-1', snsTopicArn: 'arn:aws:sns:eu-west-1:1:mail',
}

const seed = async (prisma: PrismaClient) => {
  const org = await prisma.organization.create({ data: { name: `sig ${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.local`, displayName: 'Owner' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  const channel = await prisma.channel.create({ data: { label: 'mail', organizationId: org.id, projectId: project.id,
    slug: `mail-${randomUUID()}`, systemChannelType: 'agent_email', teamId: team.id } })
  const agent = await prisma.agent.create({ data: { name: 'Scout', organizationId: org.id, teamId: team.id,
    role: 'assistant' } })
  const mailbox = await prisma.agentMailbox.create({ data: { address: `sig-${randomUUID().slice(0, 8)}@nessie.works`,
    agentId: agent.id, channelId: channel.id, organizationId: org.id, teamId: team.id, createdByUserId: user.id,
    enabled: true, canSend: true, inferenceOrigin: { userId: user.id, consentId: randomUUID() } } })
  return { agentId: agent.id, channelId: channel.id, mailbox, organizationId: org.id, teamId: team.id, userId: user.id }
}

runDatabaseTest('a hosted agent send carries the signature frozen with its draft, to the wire', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  let raw = ''
  const transport = { sendRaw: async (send: { rawMessage: string }) => {
    raw = send.rawMessage
    return { sesMessageId: 'ses-sig' }
  } } as unknown as AgentMailTransport
  try {
    const templateKey = { scopeKind_scopeId_operationKey: {
      scopeKind: 'email_signature_template', scopeId: 'org', operationKey: seeded.organizationId,
    } }
    const settingKey = { scopeKind_scopeId_operationKey: {
      scopeKind: 'mailbox_signature_setting', scopeId: 'agent', operationKey: seeded.mailbox.id,
    } }
    let tplPayload: Record<string, unknown> = {
      organizationId: seeded.organizationId,
      bodyMarkdown: '**{FULL_NAME}**\n{POSITION}\nTel: {PHONE}',
      applyToAll: false,
      design: null,
      fields: [],
    }
    await prisma.operationReceipt.create({ data: {
      scopeKind: 'email_signature_template', scopeId: 'org', operationKey: seeded.organizationId,
      organizationId: seeded.organizationId, payload: tplPayload,
    } })
    const draft = (text: string) => signHostedEmailDraft(prisma, { organizationId: seeded.organizationId,
      agentId: seeded.agentId, mailbox: { ...seeded.mailbox, displayName: null }, text })

    // Without its own setting, the agent mailbox follows the company switch.
    assert.deepEqual(await draft('Hello'), { text: 'Hello' })
    const write = (agentSubtitle: string | null) => prisma.$transaction((tx) => writeMailboxSignatureSettings(tx, {
      organizationId: seeded.organizationId, teamId: seeded.teamId, userId: seeded.userId,
      kind: 'agent', mailboxId: seeded.mailbox.id, write: { agentSubtitle },
    }))
    assert.equal((await write('Your support agent')).source, 'company')
    assert.deepEqual(await draft('Hello'), { text: 'Hello' })
    tplPayload = { ...tplPayload, applyToAll: true }
    await prisma.operationReceipt.update({ where: templateKey, data: { payload: tplPayload } })
    assert.equal((await draft('Hello')).text, 'Hello\n\n-- \nScout\nYour support agent')
    await write(null)
    assert.equal((await draft('Hello')).text, `Hello\n\n-- \nScout\n${DEFAULT_AGENT_SIGNATURE_SUBTITLE}`)
    const existingSetting = ((await prisma.operationReceipt.findUniqueOrThrow({ where: settingKey })).payload ?? {}) as Record<string, unknown>
    await prisma.operationReceipt.update({ where: settingKey, data: { payload: { ...existingSetting, enabled: false } } })
    assert.deepEqual(await draft('Hello'), { text: 'Hello' })
    tplPayload = { ...tplPayload, applyToAll: false }
    await prisma.operationReceipt.update({ where: templateKey, data: { payload: tplPayload } })
    await prisma.operationReceipt.update({ where: settingKey, data: { payload: { ...existingSetting, enabled: true } } })
    const frozen = await draft('Hello Petra')
    assert.equal(frozen.text, `Hello Petra\n\n-- \nScout\n${DEFAULT_AGENT_SIGNATURE_SUBTITLE}`)
    assert.match(frozen.html ?? '', /<strong>Scout<\/strong>/)

    const queued = await queueOutboundEmail({ prisma, config, transport }, {
      mailboxId: seeded.mailbox.id, organizationId: seeded.organizationId, sendKey: randomUUID(),
      subject: 'Hi', to: ['petra@example.com'], ...frozen,
    })
    // A template edit after the freeze reaches neither the queued row nor the wire.
    tplPayload = { ...tplPayload, bodyMarkdown: 'Changed {FULL_NAME}' }
    await prisma.operationReceipt.update({ where: templateKey, data: { payload: tplPayload } })
    const row = await prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
    assert.equal(row.textBody, frozen.text)
    assert.equal(row.htmlBody, frozen.html)

    assert.equal((await dispatchQueuedEmail({ prisma, config, transport }, queued.id)).status, 'sent')
    assert.match(raw, /Content-Type: multipart\/alternative/)
    const parsed = await parseInboundEmail(Buffer.from(raw))
    assert.equal(parsed.textBody.trim(), frozen.text.trim())
    assert.match(parsed.htmlBody ?? '', /<strong>Scout<\/strong>/)
    assert.doesNotMatch(parsed.textBody, /Changed/)
  } finally {
    await prisma.queueJob.deleteMany({ where: { topic: 'agent-email.send',
      payload: { path: ['organizationId'], equals: seeded.organizationId } } })
    await prisma.agentMailbox.delete({ where: { id: seeded.mailbox.id } })
    await prisma.channel.delete({ where: { id: seeded.channelId } }).catch(() => undefined)
    await prisma.organization.delete({ where: { id: seeded.organizationId } })
    await prisma.user.delete({ where: { id: seeded.userId } })
    await prisma.$disconnect()
  }
})
