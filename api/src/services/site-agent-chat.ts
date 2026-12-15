import { randomUUID } from 'node:crypto'
import { requireSiteOccurrence } from './site-agent-occurrence.js'
import type { PrismaClient } from '@prisma/client'
import {
  captureSiteAgentPublicationContext, SiteAgentChatInputSchema, SiteAgentModelAnswerSchema,
  type AuthorizedActionContext, type SiteAgentChatInput,
} from '@nessie/schemas'
import { isCreditsExhaustedError, isRequesterIdentityRefusal, LedgerIdentityError,
  type HumanAuthorityAdmission, type LedgerIdentityService, type ModelClient } from '@nessie/runtime'

import { loadSiteAgentAuthority, SiteAgentError } from './site-agent-authority.js'
import { buildSiteAgentModelMessages } from './site-agent-model-contract.js'
import { recordSiteAgentPage, requireSiteAgentObservation, requireSiteAgentRoute } from './site-agent-observations.js'
import { executableSiteAgentCapabilities } from './site-agent-capability-access.js'
import { buildSiteAgentModelTools } from './site-agent-model-tools.js'
import type { SiteAgentDecisionClient } from './site-agent-decision-client.js'
import type { SiteAgentPilotConfig } from './site-agent-pilot-config.js'
import type { authorizeUoaRequest } from './uoa-request-authorization.js'

export type SiteAgentModelRefusal = 'provider' | 'schema' | 'action_shape' | 'capability' | 'empty'
export type SiteAgentChatDeps = {
  durableRound?: { turnId: string; first: boolean }
  historyWarning?: 'uncertain_action'
  onModelRefusal?: (reason: SiteAgentModelRefusal) => void
  prisma: PrismaClient; modelClient: Pick<ModelClient, 'chatResult'> | null
  siteAgentDecisionClient: SiteAgentDecisionClient | null
  ledgerIdentity: LedgerIdentityService | null
  pilot: SiteAgentPilotConfig | null; ledgerRouted: boolean
  humanAuthority?: HumanAuthorityAdmission
  authorize?: typeof authorizeUoaRequest
}

export const answerSiteAgent = async (
  deps: SiteAgentChatDeps, actor: AuthorizedActionContext, received: SiteAgentChatInput,
) => {
  const parsedInput = SiteAgentChatInputSchema.safeParse(received)
  if (!parsedInput.success) throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED', 'Read the complete current page again.')
  const input = structuredClone(parsedInput.data)
  const context = captureSiteAgentPublicationContext(input)
  requireSiteAgentRoute(input.page.routeTemplate)
  for (const step of input.progress ?? []) {
    requireSiteAgentRoute(step.fromRouteTemplate)
    requireSiteAgentRoute(step.toRouteTemplate)
  }
  if (!deps.siteAgentDecisionClient) throw new SiteAgentError('SITE_AGENT_UNAVAILABLE', 'Site assistance is unavailable.')
  const authority = await loadSiteAgentAuthority({ ...deps, actor })
  const occurrenceId = deps.durableRound?.turnId ?? input.continuation?.occurrenceId ?? randomUUID()
  const goal = deps.durableRound?.turnId ?? [...input.messages].reverse().find(m => m.role === 'user')?.content ?? null
  const checkOccurrence = (create: boolean) => requireSiteOccurrence(deps.prisma, actor, authority,
    occurrenceId, input.page.instanceId, goal, create)
  await checkOccurrence(deps.durableRound?.first ?? !input.continuation)
  if (!deps.durableRound && input.continuation) {
    const consumed = await deps.prisma.agentTriggerDelivery.updateMany({ where: { id: occurrenceId,
      result: { equals: { roundId: input.continuation.roundId } } }, data: { result: { processing: true } } })
    if (!consumed.count) throw new SiteAgentError('SITE_AGENT_PAGE_CHANGED', 'Start a new site assistance turn.')
  }
  const agentName = authority.installation.conversationEnabled ? await deps.prisma.agent.findFirst({
    where: { id: authority.installation.agentId, organizationId: authority.installation.organizationId,
      teamId: authority.installation.teamId, deletedAt: null }, select: { name: true },
  }) : null
  const observation = await recordSiteAgentPage(deps.prisma, {
    installationId: authority.installation.id, scope: authority.scope, page: input.page, snapshot: input.page, context,
  })
  // This is the one explicitly published product store. Never read the installation
  // agent's prompt, thoughts, documents, messages or customer's prior-page content.
  const procedures = input.page.capabilityStatus === 'ready'
    ? await deps.prisma.siteAgentProcedure.findMany({ where: {
      installationId: authority.installation.id, routeTemplate: input.page.routeTemplate,
      capabilityFingerprint: input.page.capabilityFingerprint,
    }, orderBy: { createdAt: 'desc' }, take: 10, select: { text: true } }) : []
  let raw: unknown
  try {
    const decision = buildSiteAgentModelTools(input, authority.canTeach)
    const result = await deps.siteAgentDecisionClient.decide(buildSiteAgentModelMessages(input,
      procedures.map((procedure) => procedure.text), authority.canTeach, deps.historyWarning === 'uncertain_action', agentName?.name),
    decision.tools, authority.usage)
    raw = decision.answer(result.toolCalls, result.outputText, result.finishReason)
  } catch (error) {
    if (isCreditsExhaustedError(error) || isRequesterIdentityRefusal(error)
      || error instanceof LedgerIdentityError) throw error
    deps.onModelRefusal?.('provider')
    // Provider/JSON errors can quote the ephemeral page. Never send them to the global logger.
    throw new SiteAgentError('SITE_AGENT_MODEL_INVALID', 'The assistant could not prepare a valid page action.')
  }
  const parsed = SiteAgentModelAnswerSchema.safeParse(raw)
  if (!parsed.success) {
    deps.onModelRefusal?.('schema')
    throw new SiteAgentError('SITE_AGENT_MODEL_INVALID', 'The assistant could not prepare a valid page action.')
  }
  if ((!parsed.data.reply.trim() && !parsed.data.action
    && !(authority.canTeach && parsed.data.procedureCandidate)) || (parsed.data.action
    && !input.page.tools.some((tool) => tool.name === parsed.data.action?.name))
    || (parsed.data.action ? parsed.data.turnState !== undefined : parsed.data.turnState === undefined)) {
    deps.onModelRefusal?.('action_shape')
    throw new SiteAgentError('SITE_AGENT_MODEL_INVALID', 'The assistant could not prepare a valid page action.')
  }
  const action = parsed.data.action
  if (action?.name === 'page_tool_execute' && (action.arguments.capabilityFingerprint !== input.page.capabilityFingerprint
    || !executableSiteAgentCapabilities(input.page).some((capability) => capability.ref === action.arguments.ref))) {
    deps.onModelRefusal?.('capability')
    throw new SiteAgentError('SITE_AGENT_MODEL_INVALID', 'The assistant could not prepare a valid page action.')
  }
  const current = await loadSiteAgentAuthority({ ...deps, actor })
  await checkOccurrence(false)
  await requireSiteAgentObservation(deps.prisma, { installationId: authority.installation.id,
    scope: authority.scope, observationId: observation.id, pageEpoch: input.page.epoch,
    instanceId: input.page.instanceId })
  const { procedureCandidate, ...answer } = parsed.data
  if (!answer.reply.trim() && !answer.action && !(current.canTeach && procedureCandidate)) {
    deps.onModelRefusal?.('empty')
    throw new SiteAgentError('SITE_AGENT_MODEL_INVALID', 'The assistant could not prepare a valid page action.')
  }
  const continuation = action && !deps.durableRound ? { occurrenceId, roundId: randomUUID() } : null
  if (continuation) await deps.prisma.agentTriggerDelivery.update({ where: { id: occurrenceId },
    data: { result: { roundId: continuation.roundId } } })
  return { ...answer, ...(continuation ? { continuation } : {}),
    ...(current.canTeach && procedureCandidate ? { procedureCandidate } : {}),
    pageEpoch: input.page.epoch, pageInstanceId: input.page.instanceId, observationId: observation.id,
    canTeach: current.canTeach }
}
