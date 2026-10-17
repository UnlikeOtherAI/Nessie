import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AgentMailConfig, AgentMailTransport, SesInboundReceipt } from '@nessie/agent-mail'
import type { FileService, PgRealtimeTransport } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, externalAgentHomeKey } from '@nessie/schemas'
import type { EmailProcessingDeps } from '../../src/control/agent-email/processing.js'
import { deleteThreadQueueJobs } from './support.js'

export const seedProcessingMailbox = async (prisma: PrismaClient, external = false) => {
  const org = await prisma.organization.create({ data: { name: `processing-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.local`, displayName: 'Local manager' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  await prisma.organizationPrincipal.create({ data: { organizationId: org.id, userId: user.id, uoaSub: null } })
  const project = await prisma.project.create({ data: { name: 'Mail team', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 'Mail team', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  const productSlug = `mail-bridge-${randomUUID()}`
  const channel = await prisma.channel.create({ data: {
    organizationId: org.id, projectId: project.id, teamId: team.id, label: 'Mailbox',
    slug: `mail-${randomUUID()}`, systemChannelType: external ? 'external_agent' : 'agent_email',
    ...(external ? { type: 'dm', visibility: 'private', dmKey: externalAgentHomeKey({
      organizationId: org.id, externalTeamId: team.id, productSlug, userId: user.id,
    }) } : {}),
  } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    projectId: project.id, name: 'Processing test', role: 'assistant',
    ...(external ? { executionMode: 'external_mcp', ownerUserId: user.id } : {}),
    systemPrompt: 'Reply only if specifically asked.' } })
  await prisma.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id } })
  const mailbox = await prisma.agentMailbox.create({ data: {
    agentId: agent.id, organizationId: org.id, teamId: team.id, channelId: channel.id,
    address: `processing-${randomUUID()}@team.example.nessie.works`, createdByUserId: user.id,
    principalUserId: external ? user.id : null,
    inferenceOrigin: { consentId: randomUUID(), userId: user.id }, enabled: true, canSend: true,
  } })
  const externalCatalog = external ? await prisma.mcpCatalogEntry.create({ data: {
    organizationId: org.id, name: productSlug, label: 'Mail bridge test',
    description: 'Isolated external email fixture', protocol: 'http', authMethod: 'none', authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: 'https://mail-bridge.example.test/mcp' },
    status: 'published', visibility: 'public', createdBy: user.id,
  } }) : null
  const externalInstance = externalCatalog ? await prisma.mcpServerInstance.create({ data: {
    organizationId: org.id, scopeType: 'user', scopeId: user.id, installedBy: user.id, lifecycleState: 'active',
    catalogEntryId: externalCatalog.id,
  } }) : null
  return { org, user, project, team, channel, agent, mailbox, externalInstance }
}
export type ProcessingSeed = Awaited<ReturnType<typeof seedProcessingMailbox>>

export const cleanupProcessingSeed = async (prisma: PrismaClient, seed: ProcessingSeed) => {
  const threads = await prisma.thread.findMany({ where: { channelId: seed.channel.id }, select: { id: true } })
  for (const thread of threads) await deleteThreadQueueJobs(prisma, thread.id)
  await prisma.agentMailbox.deleteMany({ where: { organizationId: seed.org.id } })
  await prisma.organization.delete({ where: { id: seed.org.id } })
  await prisma.user.delete({ where: { id: seed.user.id } })
}
const config: AgentMailConfig = { customDomains: false, domain: 'nessie.works', inboundBucket: 'mail',
  inboundPrefix: '', inboundRetentionDays: 30, maxInboundBytes: 25 * 1024 * 1024,
  maxSendsPerHour: 30, sesRegion: 'eu-west-1', snsTopicArn: 'arn:aws:sns:eu-west-1:1:mail' }
export const receipt = (seed: ProcessingSeed, id = randomUUID()): SesInboundReceipt => ({
  kind: 'inbound', sesMessageId: id, envelopeRecipients: [seed.mailbox.address],
  envelopeFrom: 'sender@example.com', s3ObjectKey: `inbound/${id}`, s3Bucket: 'mail',
  receivedAt: new Date().toISOString(),
  verdicts: { dkim: 'PASS', dmarc: 'PASS', spam: 'PASS', spf: 'PASS', virus: 'PASS' },
})
export const processingDeps = (prisma: PrismaClient, seed: ProcessingSeed,
  body = 'Prosím, podívej se na návrh. Thx m8, cn u reply?'): EmailProcessingDeps => {
  const raw = `From: Sender <sender@example.com>\r\nTo: ${seed.mailbox.address}\r\n`
    + `Subject: New proposal\r\nMessage-ID: <${randomUUID()}@example.com>\r\n`
    + `Content-Type: text/plain; charset=utf-8\r\n\r\n${body}`
  return { prisma, config,
    files: { store: async () => ({ attachment: {}, bytesWritten: 0 }),
      purgeEmailMessageFiles: async () => undefined } as unknown as FileService,
    realtimeTransport: { publishWs: async () => undefined } as unknown as PgRealtimeTransport,
    transport: { getInboundObject: async () => Buffer.from(raw),
      headInboundObject: async () => ({ contentLength: Buffer.byteLength(raw) }),
      deleteInboundObject: async () => undefined } as unknown as AgentMailTransport,
    modelClient: { embeddingModel: 'test-mail-embedding',
      embedMany: async () => [Array(EMBEDDING_DIMENSIONS).fill(0.1) as number[]] },
    decisionClient: { evaluate: async () => ({ response: {
      type: 'choice', choice: 'no_reply', probabilities: { reply: 0.01, no_reply: 0.99 },
    } }) },
  }
}

export const barrier = () => {
  let release!: () => void
  let arrived!: () => void
  return { arrived: new Promise<void>((resolve) => { arrived = resolve }),
    released: new Promise<void>((resolve) => { release = resolve }),
    enter: () => arrived(), release: () => release() }
}
