import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { CURRENT_FINANCE_TERMS_VERSION } from '@nessie/schemas/finance-terms'
import { CFO_SLUG } from '@nessie/team-admin'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'

export { CURRENT_FINANCE_TERMS_VERSION }

type FinanceGateRunContext = {
  agent: { systemSlug?: string | null }
  channel: { organizationId: string }
}

export const FINANCE_TERMS_REQUIRED_MESSAGE =
  'Before the CFO agent or Finance tools can perform financial work, you must review and accept the '
  + `Finance & CFO Terms & Legal Disclaimer (version ${CURRENT_FINANCE_TERMS_VERSION}). `
  + 'Please open [Finance](/finance) to read and accept the terms, then try your request again.'

export type FinanceTermsGateResult =
  | {
    allowed: true
    termsVersion: string
    acceptanceId: string
    acceptedAt: Date
  }
  | {
    allowed: false
    requiredVersion: string
    message: string
  }

export const isFinanceGatedTool = (toolName: string): boolean => {
  const normalized = toolName.trim().toLowerCase()
  return normalized.startsWith('finance_') || normalized.startsWith('mcp_finance_')
}

/**
 * Fail-closed server-side check confirming a human user has explicitly accepted
 * the active version of the Finance & CFO Terms & Legal Disclaimer in this org.
 */
export const checkUserFinanceTermsGate = async (
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: { organizationId: string; userId: string },
): Promise<FinanceTermsGateResult> => {
  const acceptance = await prisma.financeTermsAcceptance.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      termsVersion: CURRENT_FINANCE_TERMS_VERSION,
    },
    orderBy: { acceptedAt: 'desc' },
    select: { id: true, acceptedAt: true, termsVersion: true },
  })
  if (acceptance) {
    return {
      allowed: true,
      termsVersion: acceptance.termsVersion,
      acceptanceId: acceptance.id,
      acceptedAt: acceptance.acceptedAt,
    }
  }
  return {
    allowed: false,
    requiredVersion: CURRENT_FINANCE_TERMS_VERSION,
    message: FINANCE_TERMS_REQUIRED_MESSAGE,
  }
}

/**
 * Tool-dispatch refusal checked in `runToolConfinement`: blocks any `finance_*`
 * tool call (builtin or MCP) or any tool invoked by the CFO agent when acting
 * for a human user who has not accepted the current Finance & CFO Terms.
 */
export const financeTermsToolRefusal = async (
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: {
    context: FinanceGateRunContext
    actorContext: AuthorizedActionContext
    toolName: string
    mcpOriginalToolName?: string | null
  },
): Promise<string | null> => {
  const isGated =
    input.context.agent.systemSlug === CFO_SLUG
    || isFinanceGatedTool(input.toolName)
    || Boolean(input.mcpOriginalToolName && isFinanceGatedTool(input.mcpOriginalToolName))
  if (!isGated) return null

  const userId = effectiveUserIdOfActor(input.actorContext)
  if (!userId) return null

  const gate = await checkUserFinanceTermsGate(prisma, {
    organizationId: input.context.channel.organizationId,
    userId,
  })
  return gate.allowed ? null : gate.message
}

/**
 * Run-level refusal for direct CFO agent runs invoked by a human user who has
 * not yet accepted the active Finance & CFO Terms.
 */
export const checkCfoRunFinanceTermsRefusal = async (
  prisma: Pick<PrismaClient, 'financeTermsAcceptance'>,
  input: {
    context: FinanceGateRunContext
    actorContext: AuthorizedActionContext
  },
): Promise<string | null> => {
  if (input.context.agent.systemSlug !== CFO_SLUG) return null
  const userId = effectiveUserIdOfActor(input.actorContext)
  if (!userId) return null

  const gate = await checkUserFinanceTermsGate(prisma, {
    organizationId: input.context.channel.organizationId,
    userId,
  })
  return gate.allowed ? null : gate.message
}
