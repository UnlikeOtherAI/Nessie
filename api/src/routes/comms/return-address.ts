import type { PrismaClient } from '@prisma/client'
import { readTeamInterface } from '@nessie/team-admin'

import { interfaceAppUrl } from '../../lib/family-origin.js'
import { localAdminOrigins } from '../../lib/local-admin.js'
import { resolveTeamAppUrl } from '../../services/team-app-address.js'
import type { UoaRosterDeps } from '../../services/uoa-org-roster.js'
import { commsAdminBaseUrl } from './oauth-config.js'

/**
 * Where a person lands after a provider's consent screen
 * (docs/standards/setup-flows.md → "Coming back from a consent screen").
 *
 * By default the callback returns to Settings › Accounts on the admin's own
 * address. A screen may ask to come back to itself instead (`returnTo` on
 * `POST /api/v1/comms/connections/:provider/start`), but only to an address of
 * the team's own app: the same origin, compared exactly, under the app's own
 * folder. A free URL would make the callback an open redirect, so anything
 * else is refused before a consent flow starts.
 */

/** Resolve a return against the shared app or the selected team's registered app address. */
export const resolveCommsReturnUrl = async (
  deps: {
    prisma: Pick<PrismaClient, 'scopedSetting' | 'team'>
    config: { mode: string }
    teamHostBaseDomain?: string | undefined
    rosterDeps?: UoaRosterDeps
  },
  teamId: string,
  returnTo: string,
): Promise<string | null> => {
  const { prisma, config, teamHostBaseDomain } = deps
  const teamInterface = await readTeamInterface(prisma, teamId)
  // A family's app is the family address and nothing else, once the deployment has one.
  const family = teamInterface === 'family' ? interfaceAppUrl('family') : null
  if (family) return acceptedReturnUrl(returnTo, [family])

  const admin = commsAdminBaseUrl(config)
  const addresses = config.mode === 'local' ? [admin, ...localAdminOrigins()] : [admin]
  const sharedReturn = acceptedReturnUrl(returnTo, addresses)
  if (sharedReturn || teamInterface !== 'work' || !teamHostBaseDomain) return sharedReturn

  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { externalTeamId: true } })
  if (!team?.externalTeamId) return null
  const teamAddress = await resolveTeamAppUrl({ ...deps, teamHostBaseDomain }, team.externalTeamId)
  return teamAddress ? acceptedReturnUrl(returnTo, [teamAddress]) : null
}

/**
 * The return address to keep, normalised, when it sits under one of the
 * team's app addresses; null for anything else. An address is an origin and
 * an optional folder (`https://family.example/app`): the return must have that
 * origin exactly and a path that is the folder or inside it. Credentials in
 * the address and a fragment are never kept.
 */
export const acceptedReturnUrl = (returnTo: string, addresses: readonly string[]): string | null => {
  if (!URL.canParse(returnTo)) return null
  const target = new URL(returnTo)
  if (target.username || target.password) return null
  target.hash = ''
  for (const address of addresses) {
    if (!URL.canParse(address)) continue
    const app = new URL(address)
    if (target.origin !== app.origin) continue
    const folder = app.pathname.replace(/\/+$/, '')
    if (!folder || target.pathname === folder || target.pathname.startsWith(`${folder}/`)) return target.toString()
  }
  return null
}

/** The callback's redirect: the kept return address, or Settings › Accounts, with the outcome's query. */
export const consentReturnUrl = (
  config: { mode: string },
  returnTo: string | null | undefined,
  params: Record<string, string>,
): string => {
  if (returnTo && URL.canParse(returnTo)) {
    const target = new URL(returnTo)
    for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value)
    return target.toString()
  }
  return `${commsAdminBaseUrl(config)}/settings/accounts?${new URLSearchParams(params).toString()}`
}
