import type { McpToolResult } from '@nessie/mcp-client'

import { readDeepCrmAnswer } from '../../run/deepcrm-transport.js'
import type { ConsentRefusal } from './consent-crm.js'

/**
 * One DeepCRM tool called as the data subject: a person's own act on a form or
 * a link in an email. The call carries Nessie's app key and a subject
 * attestation for the team's UOA organisation and team, and no colleague's
 * delegation. DeepCRM takes it only for the tools the `subjectTools` of
 * Nessie's app registration name (docs/deployment/configuration.md).
 */

/** One subject-attested DeepCRM tool call for one team. */
export type DeepCrmSubjectCall = (tool: string, args: Record<string, unknown>) => Promise<McpToolResult>

/** The call for a team's UOA organisation and team; null when this deployment cannot sign one. */
export type DeepCrmSubjectCallFor = (
  team: { externalOrgId: string; externalTeamId: string },
) => DeepCrmSubjectCall | null

export type DeepCrmTeam = { externalOrgId: string | null; externalTeamId: string | null }

export type DeepCrmSubjectAnswer =
  | { kind: 'complete'; structured: Record<string, unknown> | null }
  /** `structured` is the error as DeepCRM sent it, with the input it names; null for a change that needs approving. */
  | { kind: 'refused'; refusal: ConsentRefusal; structured: Record<string, unknown> | null }
  /** No answer, or one that says "not now": ask again later. */
  | { kind: 'unavailable'; reason: string }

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

export const callDeepCrmAsSubject = async (
  callFor: DeepCrmSubjectCallFor,
  team: DeepCrmTeam,
  tool: string,
  args: Record<string, unknown>,
): Promise<DeepCrmSubjectAnswer> => {
  if (!team.externalOrgId || !team.externalTeamId) {
    return { kind: 'unavailable', reason: 'the CRM authority names no UOA organisation and team' }
  }
  const call = callFor({ externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId })
  if (!call) return { kind: 'unavailable', reason: 'this deployment signs no DeepCRM subject call' }
  let result: McpToolResult
  try {
    result = await call(tool, args)
  } catch (error) {
    return { kind: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
  const answer = readDeepCrmAnswer(result)
  // A subject has nobody to approve with, so a question back is a change that needs approving.
  if (answer.kind === 'input_required' || answer.kind === 'unsupported_input') {
    return { kind: 'refused', refusal: 'approvalRequired', structured: null }
  }
  if (answer.kind === 'complete') return { kind: 'complete', structured: answer.structured }
  const refusal = answer.code ? REFUSALS[answer.code] : undefined
  return refusal
    ? { kind: 'refused', refusal, structured: answer.structured }
    : { kind: 'unavailable', reason: `DeepCRM answered ${answer.code ?? 'an error'}` }
}
