import type { AuthorizedActionContext, TeamSectionPolicy } from '@nessie/schemas'

import { isGuestActor } from '../lib/guest-api-access.js'

export type RequestAdmissionFacts = {
  readonly externalOrgId: string | null
  readonly isGuest: boolean
  readonly localRole?: string
  readonly organizationId: string
  readonly teamId: string
  readonly teamSectionPolicy: TeamSectionPolicy
  readonly userId: string
}

type AttachedFacts = {
  binding: string
  facts: RequestAdmissionFacts
}

// eslint-disable-next-line no-restricted-syntax -- Request-scoped WeakMap retired on onResponse.
const admissionFacts = new WeakMap<AuthorizedActionContext, AttachedFacts>()

const bindingOf = (actor: AuthorizedActionContext): string => JSON.stringify([
  actor.actor.actorType,
  actor.actor.actorId,
  actor.tenant.organizationId,
  actor.tenant.teamId ?? null,
  actor.actionContext.effectiveUserId ?? null,
])

/**
 * Attach live per-request facts loaded during request admission so downstream
 * hooks and read handlers in the exact same request avoid re-querying
 * `organizations`, `guest_setups`, and `team_section_rules`.
 *
 * Strictly bound to `(actor, organizationId, teamId)` and retired on `onResponse`.
 *
 * `isGuest` and `teamSectionPolicy` come from Nessie's own records. A guest who
 * is one only by their live UnlikeOtherAI role may have no record yet, so the
 * facts are never handed out for such a person: each reader asks as it would
 * without them, and applies the live role itself.
 */
export const attachRequestAdmissionFacts = (
  actor: AuthorizedActionContext,
  facts: RequestAdmissionFacts,
): void => {
  admissionFacts.set(actor, { binding: bindingOf(actor), facts })
}

export const requestAdmissionFactsOf = (
  actor: AuthorizedActionContext | null | undefined,
): RequestAdmissionFacts | undefined => {
  if (!actor) return undefined
  const entry = admissionFacts.get(actor)
  if (!entry || entry.binding !== bindingOf(actor) || isGuestActor(actor)) return undefined
  return entry.facts
}

export const retireRequestAdmissionFacts = (
  actor: AuthorizedActionContext | null | undefined,
): void => {
  if (!actor) return
  admissionFacts.delete(actor)
}
