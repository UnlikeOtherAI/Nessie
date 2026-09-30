import { AsyncLocalStorage } from 'node:async_hooks'

import { TeamScopeError, withoutAdmittedTeamScope, withAdmittedTeamScope } from '@nessie/db'

import { assertTeamAdmission, type TeamAdmission } from './team-admission.js'

const authorities = new AsyncLocalStorage<TeamAdmission>()

/** Installs the original verified proof for explicit domain control operations. */
export const withTeamAuthority = <T>(authority: TeamAdmission, body: () => T): T => {
  assertTeamAdmission(authority)
  const current = authorities.getStore()
  if (current && current !== authority) throw new TeamScopeError('The original authority cannot be replaced.')
  return authorities.run(authority, () => withAdmittedTeamScope(authority.scope, body))
}

/** No tuple parser, directory mirror, or positive authority cache participates. */
export const freshTeamAuthority = async (): Promise<TeamAdmission> => {
  const original = authorities.getStore()
  if (!original) throw new TeamScopeError('A verified original team authority is required.')
  assertTeamAdmission(original)
  const fresh = await withoutAdmittedTeamScope(() => original.refresh())
  const a = original.scope
  const b = fresh.scope
  if (a.organizationId !== b.organizationId || a.teamId !== b.teamId || a.principalId !== b.principalId
    || a.principalKind !== b.principalKind || a.subjectVersion !== b.subjectVersion
    || a.authorityKind !== b.authorityKind || a.authorityRef !== b.authorityRef
    || a.authorityFence !== b.authorityFence || a.externalOrganizationId !== b.externalOrganizationId
    || a.externalTeamId !== b.externalTeamId) {
    throw new TeamScopeError('The original team authority has changed.')
  }
  return fresh
}

export const currentTeamAuthority = (): TeamAdmission | undefined => authorities.getStore()

/** Detached lifetime work must exit both contexts before verifying its captured original proof. */
export const withoutTeamAuthority = <T>(body: () => T): T =>
  authorities.exit(() => withoutAdmittedTeamScope(body))
