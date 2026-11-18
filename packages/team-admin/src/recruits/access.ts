import { isExplicitToolGranted } from '@nessie/runtime'
import {
  isAdminActor,
  NESSIE_RECRUIT_ACCESS_GRANTER,
  NESSIE_RECRUIT_ACCESS_TOOLS,
  type AuthorizedActionContext,
  type NessieRecruitAccess,
  type NessieRecruitAccessOffer,
} from '@nessie/schemas'

import type { NessieRecruit } from './types.js'

/*
 * What a recruit's job needs beyond the tools its hire keeps
 * (docs/standards/nessie-recruits.md → "Access"). The catalogue is
 * `NESSIE_RECRUIT_ACCESS` in `@nessie/schemas`; this file answers the two
 * questions every surface asks of it — does the agent hold it, and may this
 * person grant it — from the same facts the hand-made grant is decided by.
 * The write is the API's (`api/src/services/nessie-recruit-access.ts`),
 * through the writers that grant those tools by hand.
 */

/** Whether the agent holds every tool of this access, read as the worker's gate reads it. */
export const recruitAccessHeld = (policy: unknown, access: NessieRecruitAccess): boolean =>
  NESSIE_RECRUIT_ACCESS_TOOLS[access].every((toolId) => (
    NESSIE_RECRUIT_ACCESS_GRANTER[access] === 'admin'
      ? isExplicitToolGranted(policy, toolId)
      : policyRecord(policy)[toolId] === true
  ))

const policyRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/**
 * Whether this reader may grant the access on this agent, as the hand path
 * decides it: an explicit-grant tool is an organisation owner's or admin's
 * (the protected switch's route), a lent board tool anyone's who may edit the
 * agent — its owner, an owner or admin, anyone entitled to a team-owned one.
 * This is what the list shows; the write asks the edit authority itself.
 */
export const mayGrantRecruitAccess = (
  actor: AuthorizedActionContext,
  agent: { ownerUserId: string | null },
  access: NessieRecruitAccess,
): boolean => {
  if (isAdminActor(actor)) return true
  if (NESSIE_RECRUIT_ACCESS_GRANTER[access] === 'admin') return false
  return agent.ownerUserId === null || agent.ownerUserId === actor.actor.actorId
}

/**
 * The shelf's offer, before a hire: the hirer becomes the agent's owner, so
 * whoever may hire may grant a lent board tool; an explicit-grant tool still
 * needs an owner or admin.
 */
export const recruitAccessOffers = (
  recruit: NessieRecruit,
  actor: AuthorizedActionContext,
  canHire: boolean,
): NessieRecruitAccessOffer[] => recruit.access.map((access) => ({
  access,
  canGrant: canHire && (NESSIE_RECRUIT_ACCESS_GRANTER[access] === 'owner_or_admin' || isAdminActor(actor)),
}))
