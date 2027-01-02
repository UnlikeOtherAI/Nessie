import type { ConsentAnswer, ConsentWrite } from './consent-crm.js'
import { callDeepCrmAsSubject, type DeepCrmSubjectCallFor, type DeepCrmTeam } from './deepcrm-subject.js'

/**
 * Marketing consent on DeepCRM (docs/standards/newsletter-signup-forms.md): one
 * `crm_consent_set`, made as the data subject. Confirming, unsubscribing and
 * subscribing again are the person's own acts. DeepCRM compares `at` with what
 * it holds, so a late job does not undo a later act. What a form submitted is
 * `intake-deepcrm.ts`.
 */

export const DEEPCRM_CONSENT_SET_TOOL = 'crm_consent_set'

export type DeepCrmConsentAuthority = DeepCrmTeam & { objectType: string | null }

export const deepCrmConsentArguments = (
  authority: DeepCrmConsentAuthority,
  write: ConsentWrite,
): Record<string, unknown> => ({
  at: write.at,
  ...(write.create ? { create: { data: write.create } } : {}),
  email: write.email,
  idempotency_key: write.idempotencyKey,
  // The type the authority's attribute mapping names, which `create.data` is written in.
  ...(authority.objectType ? { object_type: authority.objectType } : {}),
  source: write.source,
  state: write.state,
})

export const writeDeepCrmConsent = async (
  callFor: DeepCrmSubjectCallFor,
  authority: DeepCrmConsentAuthority,
  write: ConsentWrite,
): Promise<ConsentAnswer> => {
  const answer = await callDeepCrmAsSubject(
    callFor, authority, DEEPCRM_CONSENT_SET_TOOL, deepCrmConsentArguments(authority, write))
  if (answer.kind === 'refused') return { kind: 'refused', refusal: answer.refusal }
  if (answer.kind === 'unavailable') return answer
  const recordId = answer.structured?.record_id
  return { kind: 'written', recordId: typeof recordId === 'string' && recordId ? recordId : null }
}
