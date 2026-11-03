import {
  retireUoaOrgMeRequestScope,
  UoaOrgMeRequestScopeError, type UoaOrgMeRequestScope,
} from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

type RequestRead = { binding: string; scope: UoaOrgMeRequestScope }
// eslint-disable-next-line no-restricted-syntax -- Weak request receipts retire at onResponse; no cross-request reuse.
const requestReads = new WeakMap<AuthorizedActionContext, RequestRead>()

const bindingOf = (actor: AuthorizedActionContext): string => JSON.stringify([
  actor.actor.actorType, actor.actor.actorId, actor.tenant.organizationId,
  actor.tenant.teamId ?? null, actor.actionContext.effectiveUserId ?? null,
  actor.actionContext.uoaIdentity ?? null,
])

/**
 * Selected-team GET/HEAD admission hands the actor it admitted the scope its own
 * live read used, so the handler's `/org/me` reads share one answer. A handler
 * that outlives its response window — a stream or socket — must not read
 * through it. This value never enters a DTO or job.
 */
export const attachRequestUoaRead = (actor: AuthorizedActionContext, scope: UoaOrgMeRequestScope): void => {
  if (!actor.tenant.teamId) throw new UoaOrgMeRequestScopeError('UOA_REQUEST_SELECTED_TEAM_REQUIRED')
  retireRequestUoaRead(actor)
  requestReads.set(actor, { binding: bindingOf(actor), scope })
}

export const requestUoaReadOf = (actor: AuthorizedActionContext): UoaOrgMeRequestScope | undefined => {
  const read = requestReads.get(actor)
  if (read && read.binding !== bindingOf(actor)) {
    throw new UoaOrgMeRequestScopeError('UOA_REQUEST_ACTOR_MISMATCH')
  }
  return read?.scope
}

/** onResponse retires even a retained actor or escaped scope after the response. */
export const retireRequestUoaRead = (actor: AuthorizedActionContext | null | undefined): void => {
  if (!actor) return
  const read = requestReads.get(actor)
  if (read) retireUoaOrgMeRequestScope(read.scope)
  requestReads.delete(actor)
}
