import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { specialistHumanEntitlements } from './specialist-human-authority.js'
import { AgentSpecialistError, SpecialistAuthorityUnavailableError } from './specialist-authority-errors.js'

export type SpecialistAuthorityDeps = { humanAuthority?: HumanAuthorityAdmission;
  prepared?: PreparedSpecialistAuthorizers }
declare const brand: unique symbol
export type PreparedSpecialistAuthorizers = { readonly [brand]: true }
type SavedSource = { binding: string; actor: AuthorizedActionContext; admission?: HumanAuthorityAdmission }
const captures = new WeakMap<PreparedSpecialistAuthorizers, SavedSource>()

/** Prepare each saved human independently; a requester receipt cannot authorize an editor. */
export async function prepareSpecialistAuthorizer(db: PrismaClient, source: unknown,
  binding: string, admission?: HumanAuthorityAdmission): Promise<PreparedSpecialistAuthorizers> {
  if (!('$transaction' in db)) throw new SpecialistAuthorityUnavailableError()
  const parsed = AuthorizedActionContextSchema.safeParse(source)
  if (!parsed.success || parsed.data.actor.actorType !== 'user') throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_REVOKED',
      'The specialist must be enlisted again by an authorized editor.')
  let actor = parsed.data
  if (admission) {
    const prepared = await prepareActorHumanAuthority(admission, actor)
    if (prepared.decision.status === 'unavailable') throw new SpecialistAuthorityUnavailableError()
    if (prepared.decision.status !== 'allowed' || !prepared.actorContext) throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_REVOKED',
      'The specialist must be enlisted again by an authorized editor.')
    actor = prepared.actorContext
  } else if (actor.actionContext.uoaIdentity) throw new SpecialistAuthorityUnavailableError()
  const value = Object.freeze(Object.create(null)) as PreparedSpecialistAuthorizers
  captures.set(value, { actor, binding, admission })
  return value
}

/** Exact source equality plus current receipt custody, without remote reads under locks. */
export async function consumeSpecialistAuthorizer(db: PrismaClient | Prisma.TransactionClient,
  source: unknown, binding: string, prepared?: PreparedSpecialistAuthorizers,
  expectedAdmission?: HumanAuthorityAdmission): Promise<AuthorizedActionContext> {
  const saved = prepared && captures.get(prepared)
  if (!saved || saved.binding !== binding || expectedAdmission && saved.admission !== expectedAdmission) {
    throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_REVOKED',
      'The specialist must be enlisted again by an authorized editor.')
  }
  const parsed = AuthorizedActionContextSchema.safeParse(source)
  if (!parsed.success
    || JSON.stringify(parsed.data) !== JSON.stringify(AuthorizedActionContextSchema.parse(saved.actor))) {
    throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_REVOKED',
      'The specialist must be enlisted again by an authorized editor.')
  }
  const current = await specialistHumanEntitlements(db, saved.actor)
  if (current.kind === 'denied') throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_REVOKED',
      'The specialist must be enlisted again by an authorized editor.')
  return saved.actor
}
