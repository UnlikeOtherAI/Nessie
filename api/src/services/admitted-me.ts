import type { NessieConfig } from '@nessie/config'
import type { PrismaClient, User } from '@prisma/client'
import type { AuthorizedActionContext, MeResponse } from '@nessie/schemas'
import { adoptActorHumanOrgMe, createUoaOrgMeRequestScope, retireUoaOrgMeRequestScope } from '@nessie/runtime'

import type { SessionTokenClaims } from '../auth/session.js'
import { buildMeResponse } from './auth.js'
import { requestUoaReadOf } from './request-uoa-read.js'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'

type AdmittedMeInput = {
  prisma: PrismaClient
  config: NessieConfig
  uoaReadDeps?: UoaDirectoryRefreshDeps
  user: User
  claims: SessionTokenClaims
  /** The actor the request was admitted as, with its live roles. */
  actorContext: AuthorizedActionContext
  /** The selected-team actor whose bounded verdict supplies the `/org/me` answer, when one admitted it. */
  verdictActor?: AuthorizedActionContext
  bound: boolean
}

/**
 * Me for an admitted request, built only when a route asks for it. Its UOA
 * team directory and self profile come from the same `/org/me` answer the
 * request's verdict was derived from, while that verdict is inside its
 * deadline: through the request's own read scope when the route has one,
 * otherwise through a scope that lives only for this build. Without an
 * adoptable verdict the scope makes one read that both share.
 */
export const buildAdmittedMe = async (input: AdmittedMeInput): Promise<MeResponse> => {
  const requestScope = input.verdictActor ? requestUoaReadOf(input.verdictActor) : undefined
  const ownScope = input.bound && !requestScope ? createUoaOrgMeRequestScope() : undefined
  if (ownScope && input.verdictActor) adoptActorHumanOrgMe(input.verdictActor, ownScope)
  try {
    return await buildMeResponse(input.prisma, input.user, input.claims, input.config, {
      ...input.uoaReadDeps, uoaReadScope: requestScope ?? ownScope,
      admittedActor: input.bound ? input.actorContext : undefined,
    })
  } finally {
    if (ownScope) retireUoaOrgMeRequestScope(ownScope)
  }
}
