import type { McpToolResult } from '@nessie/mcp-client'
import { NEWSLETTER_CONSENT_NO_ACT_AT } from '@nessie/schemas'

import { readDeepCrmAnswer } from '../../run/deepcrm-transport.js'
import type { ConsentAnswer, ConsentRefusal, ConsentWrite } from './consent-crm.js'

/**
 * Marketing consent on DeepCRM (docs/standards/newsletter-signup-forms.md): one `crm_consent_set`,
 * made as the data subject. Signing up,
 * confirming and unsubscribing are the person's own acts, so the call carries
 * Nessie's app key and a subject attestation for the team's UOA organisation
 * and team, and no colleague's delegation; DeepCRM takes such a call for the
 * consent tool alone. DeepCRM compares `at` with what it holds, so a late
 * job does not undo a later act.
 */

/** One subject-attested DeepCRM tool call for one team. */
export type DeepCrmSubjectCall = (tool: string, args: Record<string, unknown>) => Promise<McpToolResult>

/** The call for a team's UOA organisation and team; null when this deployment cannot sign one. */
export type DeepCrmSubjectCallFor = (
  team: { externalOrgId: string; externalTeamId: string },
) => DeepCrmSubjectCall | null

export const DEEPCRM_CONSENT_SET_TOOL = 'crm_consent_set'

export type DeepCrmConsentAuthority = {
  externalOrgId: string | null
  externalTeamId: string | null
  objectType: string | null
}

/** DeepCRM's refusals that say something about this person's record, by what the signup row calls them. */
const REFUSALS: Readonly<Record<string, ConsentRefusal>> = {
  ACCESS_DENIED: 'denied',
  APPROVAL_REQUIRED: 'approvalRequired',
  ATTRIBUTE_ARCHIVED: 'invalid',
  ATTRIBUTE_READ_ONLY: 'invalid',
  DUPLICATE_FOUND: 'duplicate',
  EXPLICIT_ACCESS_REQUIRED: 'denied',
  FORBIDDEN: 'denied',
  PERMISSION_DENIED: 'denied',
  POLICY_DENIED: 'denied',
  SCHEMA_CONFLICT: 'invalid',
  TIER_DENIED: 'denied',
  UNAUTHORIZED: 'denied',
  UNKNOWN_ATTRIBUTE: 'invalid',
  UNKNOWN_OBJECT_TYPE: 'invalid',
  VALIDATION_FAILED: 'invalid',
}

/**
 * A write that asserts no consent still goes through the one tool a subject
 * may call: `not_confirmed` at the epoch, which DeepCRM never lets replace a
 * stored act, so it makes or matches the record and leaves consent as it was.
 */
export const deepCrmConsentArguments = (
  authority: DeepCrmConsentAuthority,
  write: ConsentWrite,
): Record<string, unknown> => ({
  at: write.recordOnly ? NEWSLETTER_CONSENT_NO_ACT_AT : write.at,
  ...(write.create ? { create: { data: write.create } } : {}),
  email: write.email,
  idempotency_key: write.idempotencyKey,
  // The type the authority's attribute mapping names, which `create.data` is written in.
  ...(authority.objectType ? { object_type: authority.objectType } : {}),
  source: write.source,
  state: write.recordOnly ? 'not_confirmed' : write.state,
})

export const writeDeepCrmConsent = async (
  callFor: DeepCrmSubjectCallFor,
  authority: DeepCrmConsentAuthority,
  write: ConsentWrite,
): Promise<ConsentAnswer> => {
  if (!authority.externalOrgId || !authority.externalTeamId) {
    return { kind: 'unavailable', reason: 'the CRM authority names no UOA organisation and team' }
  }
  const call = callFor({ externalOrgId: authority.externalOrgId, externalTeamId: authority.externalTeamId })
  if (!call) return { kind: 'unavailable', reason: 'this deployment signs no DeepCRM subject call' }
  let result: McpToolResult
  try {
    result = await call(DEEPCRM_CONSENT_SET_TOOL, deepCrmConsentArguments(authority, write))
  } catch (error) {
    return { kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
  const answer = readDeepCrmAnswer(result)
  // A subject has nobody to approve with, so a question back is a change that needs approving.
  if (answer.kind === 'input_required' || answer.kind === 'unsupported_input') {
    return { kind: 'refused', refusal: 'approvalRequired' }
  }
  if (answer.kind === 'error') {
    const refusal = answer.code ? REFUSALS[answer.code] : undefined
    return refusal ? { kind: 'refused', refusal } : { kind: 'unavailable', reason: `DeepCRM answered ${answer.code ?? 'an error'}` }
  }
  const recordId = answer.structured?.record_id
  return { kind: 'written', recordId: typeof recordId === 'string' && recordId ? recordId : null }
}
