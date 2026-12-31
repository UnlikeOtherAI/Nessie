import { createHash } from 'node:crypto'
import type { AgentAccessScope, Prisma } from '@prisma/client'
import { writeAuditEntry } from '@nessie/db'
import { financePagePath, type FinancePageId } from '@nessie/schemas/finance-intents'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeRulesRefusal } from '@nessie/schemas/finance-native-rules'

import { requireFinanceHumanAccess } from '../../services/finance-authority.js'
import { FinanceBooksError } from '../../services/finance-books/errors.js'
import { FinanceCashError } from '../../services/finance-cash/values.js'
import { FinanceClientError } from '../../services/finance-clients/errors.js'
import { FinanceDraftError } from '../../services/finance-drafts/errors.js'
import { FinanceMoneyError } from '../../services/finance-money/index.js'
import { FinanceNativeAccessError, protectFinanceNativeAction, type FinanceNativeAdmissionOptions,
  type FinanceNativeRequirement } from '../../services/finance-native-access.js'
import { FinanceNativeArtifactError } from '../../services/finance-native-artifacts/contract.js'
import { FinanceNativeCoreError } from '../../services/finance-native-core/index.js'
import { FinanceNativeReadError } from '../../services/finance-native-read/index.js'
import { financeNativeFailure } from '../../services/finance-native-transport/failure.js'
import type { McpFinanceRuntime } from '../finance-runtime.js'
import { requireScope } from '../scopes.js'
import { contextHolderId, McpImageResult, type McpToolContext, type McpToolDefinition } from '../tool-context.js'

/**
 * The one way a Finance tool runs: the scopes the person lent, their own live
 * authority carried exactly as the Finance screen carries it, and refusals as
 * structured answers the program can act on. Every answer first gets an entry
 * in the audit chain naming the credential and committing to what was asked and
 * returned; then, as the last thing before it leaves, the live credential, its
 * permissions, the selected team and every resource and source the answer read
 * are proved again.
 */

export type FinanceToolSession = {
  actor: AuthorizedActionContext
  finance: McpFinanceRuntime
  context: McpToolContext
  scope: { organizationId: string; teamId: string }
  /** Prove one thing this answer read again, immediately before it is released. */
  beforeRelease: (check: () => Promise<unknown>) => void
}
type FinanceTool = Omit<McpToolDefinition, 'run'> & {
  scopes: readonly AgentAccessScope[] | ((input: Record<string, unknown>) => readonly AgentAccessScope[])
  recovery?: string
  run: (session: FinanceToolSession, input: Record<string, unknown>) => Promise<unknown>
}

export const FINANCE_UNAVAILABLE = {
  code: 'FINANCE_UNAVAILABLE', error: 'Finance is not available on this connection.',
}
const AUTHORITY_UNAVAILABLE = {
  code: 'FINANCE_AUTHORIZATION_UNAVAILABLE', error: 'Team access could not be verified. Retry the call.',
}
const DENIED = { code: 'FINANCE_AUTHORITY_DENIED', error: 'You no longer have access to this team’s Finance.' }
const EVIDENCE_UNAVAILABLE = {
  code: 'FINANCE_EVIDENCE_UNAVAILABLE', error: 'This answer could not be recorded, so nothing is returned. Retry.',
}
/** A committed change is never reported as refused: its receipt is read again once access is current. */
const receiptWithheld = (reason: unknown, recovery?: string) => ({
  code: 'FINANCE_RECEIPT_WITHHELD', reason,
  error: recovery ?? ('The change may be saved, and its result cannot be released now. When access is current, check it with '
    + 'nessie_finance_operation_get (mode change), or nessie_finance_draft_get (mode receipt) with receiptKey. Never send it under a new key.'),
})

export class FinanceSourceChanged extends Error {}

/** The address where the person completes or checks something, or the bare path on a server with no origin. */
export const financePageUrl = async (
  session: Pick<FinanceToolSession, 'actor' | 'finance'>, page: FinancePageId, recordId?: string, entityId?: string,
): Promise<string> => {
  const path = financePagePath(page, recordId)
  // The page opens on the same business entity the program worked in, as the web's `entityId` link does.
  const scoped = entityId ? `${path}${path.includes('?') ? '&' : '?'}entityId=${encodeURIComponent(entityId)}` : path
  return `${((await session.finance.appUrl(session.actor)) ?? '').replace(/\/$/, '')}${scoped}`
}

/** The route boundary's admission for a read, repeated as one of the answer's release checks. */
export const guardFinance = async <T>(session: FinanceToolSession,
  requirements: readonly FinanceNativeRequirement[], run: () => Promise<T>,
  options?: FinanceNativeAdmissionOptions): Promise<T> => {
  const value = await protectFinanceNativeAction(session.context.prisma, session.actor, requirements, run, options)
  admitAtRelease(session, requirements, options)
  return value
}
export const admitAtRelease = (session: FinanceToolSession, requirements: readonly FinanceNativeRequirement[],
  options?: FinanceNativeAdmissionOptions) =>
  session.beforeRelease(() => protectFinanceNativeAction(session.context.prisma, session.actor, requirements,
    async () => undefined, options))
/** Receipt suggestions and statement proposals require live preparation authority. */
export const PREPARATION: FinanceNativeAdmissionOptions = { pairedPreparation: true }
export const FINANCE_CASH_VIEW: readonly FinanceNativeRequirement[] = [
  { resourceType: 'finance_cash', action: 'view' }]

/** A source another system governs is read again; what it now shows must be what is about to leave. */
export const readCurrentSource = async <T>(session: FinanceToolSession, read: () => Promise<T>,
  identity: (value: T) => unknown): Promise<T> => {
  const value = await read()
  const expected = digest(identity(value))
  session.beforeRelease(async () => {
    if (digest(identity(await read())) !== expected) throw new FinanceSourceChanged()
  })
  return value
}

const known = [FinanceBooksError, FinanceCashError, FinanceDraftError, FinanceMoneyError, FinanceNativeAccessError,
  FinanceNativeArtifactError, FinanceNativeCoreError, FinanceNativeReadError]

const guidance = (code: string): string => {
  if (code.endsWith('SCOPE_MISSING'))
    return 'Ask the person to connect this program again with the Finance permission this tool needs.'
  if (code.endsWith('PERSON_REQUIRED')) return 'The person completes this step in Finance.'
  if (code.endsWith('POLICY_DENIED')) return 'The person’s Access rules do not allow this Finance action.'
  if (code.endsWith('APPROVAL_REQUIRED')) return 'The person’s Access rules require their approval in Nessie.'
  if (code.endsWith('NOT_FOUND')) return 'That Finance record is not in the selected team.'
  if (code.endsWith('CONFLICT')) return 'The record changed, or conflicts with a saved one. Read it again.'
  if (code.endsWith('UNAVAILABLE')) return 'Finance could not complete the request. Retry; nothing is assumed.'
  return 'Finance refused this request.'
}

const rulesGuidance: Record<FinanceNativeRulesRefusal['reason'], string> = {
  later_rules: 'The issue or supply date is outside the issuer’s rule set. A later rule set for the same country covers it. '
    + 'The person chooses it in Finance settings › Issuer and numbering › Tax and rules, under Document rules.',
  outside_rules: 'No rule set for the issuer’s country covers these dates.',
  credit_rules_ended: 'The original invoice was issued under a rule set that does not cover this credit note date. '
    + 'Changing the issuer’s rule set does not help.',
  credit_rules_differ: 'The original invoice was issued under a different rule set from the one the issuer uses now. '
    + 'The person chooses the original rule set again in Finance settings › Issuer and numbering › Tax and rules.',
  e_invoicing_required: 'This country requires a structured e-invoice on this date. Nessie cannot prepare it as a PDF.',
}

/** Structural refusals only: no message, record or provider detail of the original error leaves. */
export const financeRefusal = (error: unknown): Record<string, unknown> | null => {
  if (error instanceof FinanceSourceChanged)
    return { code: 'FINANCE_SOURCE_CHANGED', error: 'A source changed while it was being read. Read it again.' }
  if (error instanceof FinanceClientError)
    return { code: error.code, state: error.state, error: guidance(error.code) }
  if (error instanceof FinanceBooksError) return { code: error.code, error: guidance(error.code) }
  if (!known.some(kind => error instanceof kind)) return null
  const { code, details } = financeNativeFailure(error)
  return { code, error: details ? rulesGuidance[details.reason] : guidance(code), ...(details ? { details } : {}),
    ...(error instanceof FinanceDraftError && error.details ? { details: error.details } : {}) }
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value
  instanceof McpImageResult ? [value.metadata, value.image] : value) ?? '').digest('hex')

/** Append what this program asked and was answered to the audit chain: commitments, never the content. */
const recordEvidence = async (
  session: FinanceToolSession, tool: FinanceTool, input: Record<string, unknown>, result: unknown,
) => {
  const { actor, context } = session
  await writeAuditEntry(context.prisma, {
    organizationId: actor.tenant.organizationId, projectId: actor.tenant.projectId ?? null,
    teamId: actor.tenant.teamId ?? null, channelId: null, actorType: 'user', actorId: actor.actor.actorId,
    action: tool.effect === 'read' ? 'finance.paired.read' : 'finance.paired.saved', resourceType: 'finance',
    resourceId: null, outcome: 'success', reason: null, requestId: actor.actionContext.requestId,
    ipAddress: context.auditRequest?.ipAddress ?? null, userAgent: context.auditRequest?.userAgent ?? null,
    metadata: { ...(context.holderId ? { via: 'home_widget' }
      : { agentCredentialId: actor.actionContext.agentCredentialId!, via: 'mcp_agent_credential' }),
      tool: tool.name, inputSha256: digest(input), resultSha256: digest(result) } as Prisma.InputJsonValue,
  })
}

/** The live credential, every permission this tool needs, the selected team and the person's standing. */
const requireStillAdmitted = async (session: FinanceToolSession, scopes: readonly AgentAccessScope[]) => {
  const { actor, context, scope } = session
  const reject = (failure: 'not_found' | 'unavailable' | 'denied'): never => {
    throw new FinanceNativeAccessError(failure === 'unavailable' ? 'authority_unavailable'
      : 'authority_denied')
  }
  await requireFinanceHumanAccess(context.prisma, actor, reject)
  // The person's own widgets hold no program credential: the check above is the whole of their standing.
  if (context.holderId) return
  const credential = await context.prisma.agentAccessCredential.findFirst({
    where: { id: actor.actionContext.agentCredentialId!, userId: actor.actor.actorId, revokedAt: null,
      expiresAt: { gt: new Date() },
      OR: [{ allTeams: true }, { teamId: scope.teamId }, { teams: { some: { teamId: scope.teamId } } }] },
    select: { scopes: true },
  })
  if (!credential) throw new FinanceNativeAccessError('authority_denied')
  if (scopes.some(needed => !credential.scopes.includes(needed)))
    throw new FinanceNativeAccessError('agent_scope_missing')
}

const runFinanceTool = async (context: McpToolContext, tool: FinanceTool, input: Record<string, unknown>) => {
  const requiredScopes = typeof tool.scopes === 'function' ? tool.scopes(input) : tool.scopes
  for (const scope of requiredScopes) requireScope(context.scopes, scope)
  const { finance, humanAuthority, actorContext } = context
  if (!finance || !humanAuthority) return FINANCE_UNAVAILABLE
  const { organizationId, teamId } = actorContext.tenant
  if (!teamId || actorContext.actor.actorType !== 'user' || !contextHolderId(context))
    return FINANCE_UNAVAILABLE
  const prepared = await prepareActorHumanAuthority(humanAuthority, actorContext,
    { fresh: tool.effect !== 'read' })
  if (prepared.decision.status === 'unavailable') return AUTHORITY_UNAVAILABLE
  if (!prepared.actorContext) return DENIED
  const checks: (() => Promise<unknown>)[] = []
  const session: FinanceToolSession = { actor: prepared.actorContext, finance, context,
    scope: { organizationId, teamId }, beforeRelease: check => { checks.push(check) } }
  let result: unknown
  try { result = await tool.run(session, input) }
  catch (error) {
    const refusal = financeRefusal(error)
    if (refusal) return refusal
    throw error
  }
  const person = typeof result === 'object' && result !== null && 'code' in result
    && result.code === 'FINANCE_PERSON_REQUIRED'
  // A write that saved something keeps its receipt recoverable; a handoff saved nothing.
  const committed = tool.effect !== 'read' && !person
  try { await recordEvidence(session, tool, input, result) }
  catch (error) {
    console.error(`[mcp] Finance evidence for ${tool.name} was not written`, error)
    return committed ? receiptWithheld('evidence_unavailable', tool.recovery) : EVIDENCE_UNAVAILABLE
  }
  // Nothing may be awaited between these checks and the answer.
  try {
    // The audit write can outlive the original receipt. Re-admit its exact
    // proof before checking the answer, even when an inner read renewed it.
    const delivery = await prepareActorHumanAuthority(humanAuthority, actorContext)
    if (!delivery.actorContext) throw new FinanceNativeAccessError(
      delivery.decision.status === 'unavailable' ? 'authority_unavailable' : 'authority_denied')
    session.actor = delivery.actorContext
    for (const check of checks) await check()
    await requireStillAdmitted(session, requiredScopes)
  } catch (error) {
    const refusal = financeRefusal(error)
    if (!refusal) throw error
    return committed ? receiptWithheld(refusal.code, tool.recovery) : refusal
  }
  return result
}

export const financeTool = (tool: FinanceTool): McpToolDefinition => {
  const { name, title, description, effect, effectForInput, inputSchema, openWorld } = tool
  return {
    name, title, description, effect,
    ...(effectForInput ? { effectForInput } : {}),
    inputSchema, ...(openWorld ? { openWorld } : {}),
    run: (context, input) => runFinanceTool(context, tool, input),
  }
}
