import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, SiteAgentChatInput } from '@nessie/schemas'
import type { DecisionModelClient, LedgerAttribution, ModelMessage, ProviderToolCall } from '@nessie/runtime'
import type { SiteAgentChatDeps } from '../src/services/site-agent-chat.js'

export const ORIGIN = 'https://app.example.test'
export const AGENTS_ROUTE = '/admin/agents'

export const fixture = async () => {
  const prisma = new PrismaClient()
  const userId = randomUUID()
  const organizations = await Promise.all(['author', 'consumer'].map((label) => prisma.organization.create({
    data: { name: `pilot-${label}-${randomUUID()}`, externalOrgId: `org_${randomUUID()}` },
  })))
  await prisma.user.create({ data: { id: userId, email: `${userId}@test.local`, displayName: 'Pilot fixture' } })
  const teams = []
  for (const org of organizations) {
    const project = await prisma.project.create({ data: { name: 'Pilot fixture', organizationId: org.id } })
    teams.push(await prisma.team.create({ data: { name: 'Pilot fixture', projectId: project.id,
      externalTeamId: `team_${randomUUID()}`, externalOrgId: org.externalOrgId } }))
  }
  const agent = await prisma.agent.create({ data: { name: 'Pilot teacher', organizationId: organizations[0]!.id,
    teamId: teams[0]!.id, systemPrompt: 'PRIVATE INSTRUCTIONS MUST NOT REACH THE MODEL' } })
  const installation = await prisma.siteAgentInstallation.create({ data: { name: 'Pilot product',
    organizationId: organizations[0]!.id, teamId: teams[0]!.id, agentId: agent.id, frontendOrigin: ORIGIN,
    instructions: 'PRIVATE INSTALLATION DATA MUST NOT REACH THE MODEL' } })
  const actors: AuthorizedActionContext[] = []
  for (let index = 0; index < 2; index++) {
    const sessionId = randomUUID()
    await prisma.authSession.create({ data: { id: sessionId, userId } })
    await prisma.refreshToken.create({ data: { id: randomUUID(), familyId: randomUUID(), sessionId,
      userId, providerId: 'uoa', providerType: 'uoa', tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 3_600_000) } })
    actors.push({ actor: { actorId: userId, actorType: 'user', roles: ['admin'] },
      tenant: { organizationId: organizations[index]!.id, teamId: teams[index]!.id },
      actionContext: { requestId: randomUUID(), sessionId, uoaIdentity: { subject: `uoa_${userId}`,
        organizationId: organizations[index]!.externalOrgId!, teamId: teams[index]!.externalTeamId!,
        tokenVersion: 1 } } })
  }
  let liveRole = 'admin'
  let revoked = false
  let onReview: (() => Promise<void>) | undefined
  let onModel: (() => void) | undefined
  let privacyChoices: Array<'safe' | 'private' | 'uncertain'> = []
  let modelAnswer: unknown = { reply: 'Open the visible control.', turnState: 'complete',
    procedureCandidate: 'Use the New agent control.' }
  let selectedCalls: ProviderToolCall[] | undefined
  const modelCalls: { usage: LedgerAttribution | undefined; messages: ModelMessage[] }[] = []
  const signed: LedgerAttribution[] = []
  const rewrites: LedgerAttribution[] = []
  const rewriteMessages: ModelMessage[][] = []
  const reviewInputs: Parameters<DecisionModelClient['evaluate']>[0][] = []
  const deps: SiteAgentChatDeps = {
    prisma, pilot: { installationId: installation.id, origin: ORIGIN }, ledgerRouted: true,
    ledgerIdentity: { requestHeaders: async (usage, options) => {
      assert.equal(options?.requireUoaIdentity, true)
      signed.push(usage)
      return { 'x-fixture-delegation': 'synthetic' }
    } },
    authorize: async (_org, identity) => revoked ? { status: 'forbidden' }
      : { status: 'allowed', role: liveRole, externalTeamIds: [identity!.teamId] },
    siteAgentDecisionClient: { close: () => {}, decide: async (messages, tools, usage) => {
      modelCalls.push({ messages, usage })
      onModel?.()
      if (modelAnswer instanceof Error) throw modelAnswer
      if (selectedCalls) return { toolCalls: selectedCalls, outputText: '', finishReason: 'tool-call' }
      const answer = modelAnswer as { action?: { name: string; arguments: Record<string, unknown> };
        reply?: string; turnState?: string; procedureCandidate?: string }
      const { procedureCandidate, ...rest } = answer
      const teacher = tools.at(-1)!.inputSchema.properties as Record<string, unknown>
      return { outputText: '', finishReason: 'tool-call', toolCalls: [{ toolCallId: randomUUID(),
        toolName: answer.action?.name ?? 'finish_turn', arguments: answer.action?.arguments
          ?? { ...rest, ...(teacher.procedureCandidate ? { procedureCandidate } : {}) } }] }
    } },
    modelClient: {
      chatResult: async (messages, options) => {
        rewrites.push(options!.usage!)
        rewriteMessages.push(messages)
        return { text: '{"text":"Use the New agent control."}', finishReason: 'stop' }
      },
    },
  }
  const decisionClient: DecisionModelClient = { evaluate: async (input) => {
    reviewInputs.push(input)
    await onReview?.()
    const choice = privacyChoices.shift() ?? 'safe'
    return { privacy: { type: 'choice', choice,
      probabilities: { safe: 0, private: 0, unsafe: 0, uncertain: 0, [choice]: 1 } } }
  } }
  const pageEpoch = randomUUID()
  const instanceId = randomUUID()
  const input = (): SiteAgentChatInput => ({ page: { instanceId, epoch: pageEpoch, routeTemplate: AGENTS_ROUTE,
    capabilityFingerprint: 'a'.repeat(64), capabilityStatus: 'ready', capabilities: [],
    title: 'Agents', text: 'New agent', tools: [{ name: 'page_click', description: 'Click a visible page control',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] } }] },
  messages: [{ role: 'user', content: 'Ukaž mi, jak přidat agenta.' }] })
  return { prisma, deps, actors, input, installation, modelCalls, signed, decisionClient, rewrites,
    rewriteMessages, reviewInputs,
    privacy: (choices: typeof privacyChoices) => { privacyChoices = choices },
    setRole: (role: string) => { liveRole = role }, revoke: () => { revoked = true },
    onReview: (callback: () => Promise<void>) => { onReview = callback },
    onModel: (callback: () => void) => { onModel = callback },
    answer: (value: unknown) => { modelAnswer = value; selectedCalls = undefined },
    toolCalls: (value: ProviderToolCall[]) => { selectedCalls = value },
    close: async () => {
      await prisma.organization.deleteMany({ where: { id: { in: organizations.map((org) => org.id) } } })
      await prisma.user.delete({ where: { id: userId } })
      await prisma.$disconnect()
    } }
}
