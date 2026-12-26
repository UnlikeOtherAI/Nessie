import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  CURRENT_FINANCE_TERMS_VERSION,
  FINANCE_TERMS_CANONICAL_PAYLOADS,
  type FinanceTermsLanguage,
} from '@nessie/schemas/finance-terms'
import { CFO_SLUG } from '@nessie/team-admin'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'

export { CURRENT_FINANCE_TERMS_VERSION }

export const CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE: Record<FinanceTermsLanguage, string> = {
  en: createHash('sha256').update(FINANCE_TERMS_CANONICAL_PAYLOADS.en, 'utf8').digest('hex'),
  cs: createHash('sha256').update(FINANCE_TERMS_CANONICAL_PAYLOADS.cs, 'utf8').digest('hex'),
}

export const CURRENT_FINANCE_TERMS_SHA256 = CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.en

export const ACTIVE_FINANCE_TERMS_SHA256_LIST: readonly string[] = [
  CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.en,
  CURRENT_FINANCE_TERMS_SHA256_BY_LANGUAGE.cs,
]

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
    termsContentSha256: string
    acceptanceId: string
    acceptedAt: Date
  }
  | {
    allowed: false
    requiredVersion: string
    requiredContentSha256: string
    message: string
  }

export const isFinanceGatedTool = (toolName: string): boolean => {
  const normalized = toolName.trim().toLowerCase()
  return (
    normalized === 'mail_send_to_finance'
    || normalized.startsWith('finance_')
    || normalized.startsWith('mcp_finance_')
  )
}

/**
 * Fail-closed server-side check confirming a human user has explicitly accepted
 * the active version and exact canonical SHA-256 (EN or CS) of the Finance & CFO Terms.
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
      termsContentSha256: { in: [...ACTIVE_FINANCE_TERMS_SHA256_LIST] },
    },
    orderBy: { acceptedAt: 'desc' },
    select: { id: true, acceptedAt: true, termsVersion: true, termsContentSha256: true },
  })
  if (acceptance) {
    return {
      allowed: true,
      termsVersion: acceptance.termsVersion,
      termsContentSha256: acceptance.termsContentSha256,
      acceptanceId: acceptance.id,
      acceptedAt: acceptance.acceptedAt,
    }
  }
  return {
    allowed: false,
    requiredVersion: CURRENT_FINANCE_TERMS_VERSION,
    requiredContentSha256: CURRENT_FINANCE_TERMS_SHA256,
    message: FINANCE_TERMS_REQUIRED_MESSAGE,
  }
}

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
