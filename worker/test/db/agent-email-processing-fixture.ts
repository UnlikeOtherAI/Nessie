import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AgentMailConfig, AgentMailTransport, SesInboundReceipt } from '@nessie/agent-mail'
import type { FileService, PgRealtimeTransport } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, externalAgentHomeKey } from '@nessie/schemas'
import type { EmailProcessingDeps } from '../../src/control/agent-email/processing.js'
import { deleteThreadQueueJobs } from './support.js'

export const seedProcessingMailbox = async (prisma: PrismaClient, external = false) => {
  const org = await prisma.organization.create({ data: { name: `processing-${randomUUID()}` } })
  // The manager also writes the fixture's mail: a team member, so the sender screen admits it.
  const user = await prisma.user.create({ data: { email: `sender-${randomUUID()}@example.com`, displayName: 'Local manager' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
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
  return { org, user, project, team, channel, agent, mailbox, externalInstance, sender: user.email! }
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
  envelopeFrom: seed.sender, s3ObjectKey: `inbound/${id}`, s3Bucket: 'mail',
  receivedAt: new Date().toISOString(),
  verdicts: { dkim: 'PASS', dmarc: 'PASS', spam: 'PASS', spf: 'PASS', virus: 'PASS' },
})
export const processingDeps = (prisma: PrismaClient, seed: ProcessingSeed,
  body = 'Prosím, podívej se na návrh. Thx m8, cn u reply?', replyTo?: string): EmailProcessingDeps => {
  const raw = `From: Sender <${seed.sender}>\r\nTo: ${seed.mailbox.address}\r\n`
    + `Subject: New proposal\r\nMessage-ID: <${randomUUID()}@example.com>\r\n`
    + (replyTo ? `In-Reply-To: <${replyTo.replace(/^<|>$/g, '')}>\r\n` : '')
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
    decisionClient: jev(() => answer('ignore')),
  }
}

type Evaluate = NonNullable<EmailProcessingDeps['decisionClient']>['evaluate']
type JevAnswers = Awaited<ReturnType<Evaluate>>
/** Jev's admission answer for the fixture's mail. */
export const answer = (choice: 'act' | 'ignore'): JevAnswers => ({ response: { type: 'choice', choice,
  probabilities: { act: choice === 'act' ? 0.99 : 0.01, ignore: choice === 'act' ? 0.01 : 0.99 } } })
/**
 * A Jev stub answering the sender-content screen (safe unless told otherwise)
 * and handing the admission question to `respond`.
 */
export const jev = (
  respond: (input: Parameters<Evaluate>[0]) => JevAnswers | Promise<JevAnswers>,
  screen: 'safe' | 'prompt_injection' = 'safe',
  onScreen: (input: Parameters<Evaluate>[0]) => void = () => undefined,
): NonNullable<EmailProcessingDeps['decisionClient']> => ({
  evaluate: async (input) => {
    if (!input.questions.screen) return respond(input)
    onScreen(input)
    return { screen: { type: 'choice', choice: screen,
      probabilities: { safe: screen === 'safe' ? 1 : 0, prompt_injection: screen === 'safe' ? 0 : 1 } } }
  },
})

export const barrier = () => {
  let release!: () => void
  let arrived!: () => void
  return { arrived: new Promise<void>((resolve) => { arrived = resolve }),
    released: new Promise<void>((resolve) => { release = resolve }),
    enter: () => arrived(), release: () => release() }
}
