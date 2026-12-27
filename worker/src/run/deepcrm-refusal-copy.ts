import type { DeepCrmPersonRefusal } from '@nessie/runtime'

/**
 * Every sentence a model reads about DeepCRM that Nessie writes rather than
 * DeepCRM (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md
 * → "Refusal copy the model reads", approvals.md → "The run parks" and
 * "Failure modes"). One table, so a refusal reads the same wherever it is
 * given.
 *
 * People are named by the display names the run already renders — never an
 * email address or a UOA subject. A name that is only an address is replaced
 * by what the person is to this run.
 */

/** Why a run holds no DeepCRM tools: a person refusal, or no DeepCRM on this Nessie. */
export type DeepCrmRefusal = DeepCrmPersonRefusal | 'unavailable'

/** A display name fit to show a model: the name, or the fallback when it is only an address. */
export const deepCrmPersonLabel = (displayName: string | null | undefined, fallback: string): string => {
  const name = displayName?.trim()
  return name && !name.includes('@') ? name : fallback
}

const capitalised = (value: string): string =>
  value.length > 0 ? `${value[0]!.toUpperCase()}${value.slice(1)}` : value

const withoutClosingStop = (value: string): string => value.trim().replace(/[.\s]+$/u, '')

export type DeepCrmRefusalNames = {
  /** The person the run acts for (or would). */
  person: string
  /** A Personal Assistant presence's principal. */
  principal?: string
  /** Who asked, when that is not the person the run acts as. */
  poster?: string
  team: string
}

/** Why this run has no DeepCRM tools, in the words the model repeats. */
export const deepCrmRefusalSentence = (refusal: DeepCrmRefusal, names: DeepCrmRefusalNames): string => {
  switch (refusal) {
    case 'no_person':
      return 'DeepCRM acts for a person, and this run has none (it was started by a ticket, a document change '
        + 'or an event). Say so; a person can ask you directly, or set up a schedule that runs as them.'
    case 'person_mismatch':
      return `DeepCRM would act for ${names.principal ?? names.person}, but ${names.poster ?? 'somebody else'} `
        + 'asked. Answer without DeepCRM, or suggest they ask their own assistant.'
    case 'not_signed_in':
      return `DeepCRM needs ${names.person} to be signed in with UnlikeOtherAI; ask them to sign in again.`
    case 'wrong_team':
      return `${capitalised(names.person)} is signed in to another team; DeepCRM here belongs to ${names.team}. `
        + 'Ask them to switch teams and ask again.'
    case 'unavailable':
      return 'DeepCRM is not set up on this Nessie.'
  }
}

/** The dispatch's fresh re-read found the tool gone or changed since the run started. */
export const deepCrmToolChangedSentence = (toolName: string): string =>
  `DeepCRM changed \`${toolName}\` since this run started. Open the DeepCRM guide in \`tool_catalog\` again `
  + 'to load its current form.'

/** The tool is unchanged, but this agent no longer holds it — a class change or a revoked grant. */
export const deepCrmGrantGoneSentence = (toolName: string, agentId: string): string =>
  `DeepCRM changed \`${toolName}\` since this run started; it now needs a grant from an owner, in Advanced → `
  + `Access on the agent's page: [Access](/agents/${agentId}?tab=access).`

/** Nessie's one addition to DeepCRM's own `POLICY_DENIED` answer. */
export const deepCrmPolicyDeniedSentence = (person: string): string =>
  `${capitalised(person)} may not do this in DeepCRM; a team admin or owner can.`

export const deepCrmUnreachableSentence = (reason: string): string =>
  `DeepCRM did not answer (${reason}). Say so; retry once if it matters.`

/** UOA refused to let the person act (their sign-in changed, they left the team). */
export const deepCrmIdentityRefusedSentence = (person: string, team: string): string =>
  `${capitalised(person)}'s sign-in no longer lets them use DeepCRM in ${team}; ask them to sign in again.`

export const DEEP_CRM_TOOL_CALL_ID_REQUIRED = 'DEEP_CRM_TOOL_CALL_ID_REQUIRED'

export const deepCrmToolCallIdRequiredSentence = (): string =>
  `${DEEP_CRM_TOOL_CALL_ID_REQUIRED}: this call carried no tool-call id, so DeepCRM cannot record which call `
  + 'it was. Call the tool again.'

export const deepCrmUnsupportedInputSentence = (toolName: string): string =>
  `DeepCRM asked for input on ${toolName} that Nessie cannot collect in a conversation. Say so; nothing changed.`

/** The model's last tool result before the run parks on an approval. */
export const deepCrmApprovalRequestedSentence = (toolName: string, message: string): string =>
  `DeepCRM needs an approval for ${toolName}: "${message}". It was posted in this conversation for a team `
  + 'admin; this run is paused until they decide (up to 23 hours). Do not call the tool again for the same change.'

/** …and on a confirmation only the person may give. */
export const deepCrmConfirmRequestedSentence = (person: string, toolName: string, message: string): string =>
  `DeepCRM needs ${person} to confirm ${toolName}: "${message}". It was posted in this conversation; this run `
  + 'is paused until they answer (up to 14 minutes).'

/** A sub-agent's call cannot park the run, so no request is opened for it. */
export const deepCrmSubAgentApprovalSentence = (toolName: string): string =>
  `DeepCRM needs a person to approve or confirm ${toolName}, and a sub-agent cannot wait for that. Report it; `
  + 'asking for the change in the main conversation opens the request.'

/** A second `input_required` on a continuation: the earlier decision did not cover this call. */
export const DEEP_CRM_REISSUED_PREFIX = 'The earlier approval did not apply to this change; DeepCRM asked again. '

export const DEEP_CRM_APPROVAL_ALREADY_USED = 'This approval was already used.'

export const DEEP_CRM_APPROVAL_TOOL_CHANGED = 'DeepCRM no longer offers this tool as it was; the approval could '
  + 'not be used.'

export const deepCrmDeclinedSentence = (person: string, message: string): string =>
  `${capitalised(person)} declined: ${withoutClosingStop(message)}.`

export const deepCrmRejectedLine = (approver: string, note: string | null): string =>
  `Rejected by ${approver}${note?.trim() ? `: ${withoutClosingStop(note)}` : ''}.`

/** How long the decision still stands at DeepCRM, in words. */
const standingFor = (remainingMs: number): string => {
  const minutes = Math.max(1, Math.ceil(remainingMs / 60_000))
  if (minutes < 90) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  return `${Math.ceil(minutes / 60)} hours`
}

export const deepCrmContinuationUnreachableSentence = (approver: string, remainingMs: number): string =>
  `DeepCRM did not answer; the approval by ${approver} stands for ${standingFor(remainingMs)} — ask again `
  + 'and I will retry.'

export const DEEP_CRM_APPROVAL_CONSUMED = 'DeepCRM reports this change was already applied or the approval was '
  + 'already used; read the record to see what happened.'

export const deepCrmApproverIdentitySentence = (approver: string, team: string): string =>
  `${capitalised(approver)}'s sign-in no longer lets them use DeepCRM in ${team}, so the approved change did not `
  + 'happen. Say so; asking again opens a new request.'
