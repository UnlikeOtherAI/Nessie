import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { UoaRefreshBindingError } from './refresh-token-uoa.js'
import {
  confirmUoaDirectServiceAccess,
  UoaBillingError,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import { resolveExternalTeamSelection } from './identity-display.js'
import { syncUoaProductAccountLinks } from './integrations.js'
import { attemptSystemAgentsBootstrap } from './system-agents-bootstrap.js'
import {
  UoaSessionRefreshError,
  type UoaSessionExchange,
  type UoaTeamSwitchTarget,
} from './uoa-session.js'
import { UoaUnrecognizedRoleError } from './uoa-roles.js'
import { UoaTeamSwitchError } from './uoa-team-switch-intent.js'
import {
  resolveUoaTeamContext,
  TeamExternalBindingConflictError,
} from './team-context.js'
import { UoaSubjectConflictError } from './team-principal.js'

const mapDirectAccessFailure = (error: UoaBillingError): never => {
  if (
    error.code === 'UOA_BILLING_FORBIDDEN'
    || error.code === 'UOA_BILLING_CONTEXT_MISMATCH'
  ) {
    throw new UoaTeamSwitchError(
      'TEAM_NOT_AVAILABLE',
      'UnlikeOtherAI did not confirm Nessie access in the target team.',
      false,
    )
  }
  if (
    error.code === 'UOA_BILLING_REAUTH_REQUIRED'
    || error.code === 'UOA_BILLING_SSO_REQUIRED'
  ) {
    throw new UoaTeamSwitchError(
      'INTERACTION_REQUIRED',
      'UnlikeOtherAI requires an interactive sign-in for this team.',
      false,
    )
  }
  throw new UoaSessionRefreshError(
    'UnlikeOtherAI access confirmation is temporarily unavailable.',
    false,
  )
}

/** Confirm product service access only with the exact verified target proof. */
export const confirmUoaTeamSwitchAccess = async (
  input: {
    sourceIdentity: UoaSessionIdentity
    target: UoaTeamSwitchTarget
  },
  deps: UoaBillingClientDeps = {},
): Promise<void> => {
  if (input.sourceIdentity.tokenVersion === null) {
    throw new UoaRefreshBindingError(
      'The UnlikeOtherAI source session is missing its credential epoch.',
    )
  }
  try {
    await confirmUoaDirectServiceAccess({
      organizationId: input.target.organizationId,
      teamId: input.target.teamId,
      tokenVersion: input.sourceIdentity.tokenVersion,
      assuranceCredentialId: input.sourceIdentity.assuranceCredentialId,
      userId: input.sourceIdentity.subject,
    }, deps)
  } catch (error) {
    if (error instanceof UoaBillingError) return mapDirectAccessFailure(error)
    throw error
  }
}

/**
 * Idempotently materialize the local org/project/team for the team UOA
 * itself proved in an authenticated response, so the session binding can then
 * resolve it. Two callers, one implementation: an explicit switch (through
 * `materializeUoaTeamSwitch`, which first pins the response to the
 * requested target) and an ordinary refresh whose successor carries a drifted
 * team — adopting that drift has to land somewhere real or fail closed,
 * exactly as a switch does. This deliberately runs after UOA returns so role
 * mapping uses the authoritative claims rather than fabricated source data.
 */
export type MaterializeUoaTeamInput = {
  identity: UoaSessionExchange['identity']
  /**
   * Where a failed system-agent bootstrap is reported. It is never thrown from
   * here: the upstream credential is already consumed, so the switch must
   * land, and the next interactive login retries the idempotent ensure.
   */
  onSystemAgentsBootstrapError: (error: unknown) => void
  userId: string
}

export const materializeUoaTeam = async (
  prisma: PrismaClient,
  input: MaterializeUoaTeamInput,
): Promise<void> => {
  // The rebind covers only the exact person UOA re-authenticated: compare the
  // stable UOA subject, never the email (UOA may change or reassign an
  // address). A user row with no subject yet — a backfill the migration left
  // NULL as ambiguous — also fails closed here; a fresh login either adopts
  // the subject or surfaces the identity conflict for operator resolution.
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { uoaSub: true },
  })
  if (!user || user.uoaSub === null || user.uoaSub !== input.identity.externalSubject) {
    throw new UoaRefreshBindingError(
      'The Nessie user no longer matches this UnlikeOtherAI session.',
    )
  }
  let context: Awaited<ReturnType<typeof resolveUoaTeamContext>>
  try {
    context = await resolveUoaTeamContext(prisma, {
      avatarUrl: input.identity.avatarUrl,
      displayName: input.identity.displayName,
      email: input.identity.email,
      uoaSub: input.identity.externalSubject,
      team: input.identity.team,
    })
  } catch (error) {
    if (error instanceof UoaSubjectConflictError) {
      // A subject conflict during materialization is as permanent as a
      // binding conflict: the source credential is already consumed upstream,
      // so force a clean reauthentication rather than retaining a dead family.
      throw new UoaRefreshBindingError(error.message)
    }
    if (error instanceof UoaUnrecognizedRoleError) {
      // The target team claims a role this deployment cannot express as a
      // local standing. Refuse the switch outright — a coerced standing is the
      // bug this fixes — and clear the intent, since retrying cannot help until
      // the domain's role vocabulary changes.
      throw new UoaTeamSwitchError(
        'TEAM_NOT_AVAILABLE',
        error.message,
        true,
      )
    }
    if (error instanceof TeamExternalBindingConflictError) {
      // UOA has already consumed the source credential at this point. Keeping
      // the old local family would retain an unusable upstream secret, so a
      // permanent local binding conflict must force a clean reauthentication.
      throw new UoaRefreshBindingError(error.message)
    }
    throw new UoaSessionRefreshError(
      'The target Nessie team is temporarily unavailable.',
      false,
    )
  }
  if (!context || context.userId !== input.userId) {
    throw new UoaSessionRefreshError(
      'The target Nessie team is temporarily unavailable.',
      false,
    )
  }
  // Organizations map 1:1 to UOA organisations, so a cross-org switch or an
  // adopted drift can land in an Organization this user has never signed into
  // interactively — its first-party account links (which the binding advance
  // requires) do not exist yet. Run the same link sync a login runs, scoped to
  // the resolved org. Retryable on failure: the rotation has not consumed
  // anything local yet, and the binding advance would fail closed without the
  // link anyway.
  try {
    await syncUoaProductAccountLinks(prisma, {
      email: input.identity.email,
      externalSubject: input.identity.externalSubject,
      organizationId: context.organizationId,
      uoaTokenVersion: input.identity.uoaTokenVersion,
      userId: input.userId,
      team: input.identity.team,
    })
  } catch {
    throw new UoaSessionRefreshError(
      'The target Nessie team is temporarily unavailable.',
      false,
    )
  }
  // Nessie's own agents — the Personal Assistant and the global tier — are
  // ensured per person at login, and this can be a person's first entry into
  // an organisation with no login coming: a switch into a team or
  // organisation they just created, an accepted invitation, an adopted drift.
  // The organisation they land in must have its assistant and its Agent
  // Designer at once, not after their next sign-in. Best-effort, reported —
  // see `attemptSystemAgentsBootstrap`.
  await attemptSystemAgentsBootstrap(
    prisma,
    { organizationId: context.organizationId, teamId: context.teamId, userId: input.userId },
    input.onSystemAgentsBootstrapError,
  )
}

/**
 * Materialize an explicit switch: the response must prove the exact team
 * the caller requested (requirement 2d) before anything local is touched.
 */
export const materializeUoaTeamSwitch = async (
  prisma: PrismaClient,
  input: MaterializeUoaTeamInput & { target: UoaTeamSwitchTarget },
): Promise<void> => {
  const selected = resolveExternalTeamSelection(input.identity.team)
  if (
    selected.organizationId !== input.target.organizationId
    || selected.teamId !== input.target.teamId
  ) {
    throw new UoaRefreshBindingError(
      'UnlikeOtherAI returned a different team while materializing the switch.',
    )
  }
  await materializeUoaTeam(prisma, {
    identity: input.identity,
    onSystemAgentsBootstrapError: input.onSystemAgentsBootstrapError,
    userId: input.userId,
  })
}
