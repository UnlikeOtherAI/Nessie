import type { PrismaClient } from '@prisma/client'
import { readTeamInterface } from '@nessie/team-admin'

import { interfaceAppUrl } from '../../lib/family-origin.js'
import { localAdminOrigins } from '../../lib/local-admin.js'
import { commsAdminBaseUrl } from './oauth-config.js'

/**
 * Where a person lands after a provider's consent screen
 * (docs/standards/setup-flows.md → "Coming back from a consent screen").
 *
 * By default the callback returns to Settings › Accounts on the admin's own
 * address. A screen may ask to come back to itself instead (`returnTo` on
 * `POST /api/comms/connections/:provider/start`), but only to an address of
 * the team's own app: the same origin, compared exactly, under the app's own
 * folder. A free URL would make the callback an open redirect, so anything
 * else is refused before a consent flow starts.
 */

/** The addresses the selected team's app is opened at; a return must sit under one of them. */
export const teamAppAddresses = async (
  db: Pick<PrismaClient, 'scopedSetting'>,
  config: { mode: string },
  teamId: string,
): Promise<string[]> => {
  // A family's app is the family address and nothing else, once the deployment has one.
  const family = (await readTeamInterface(db, teamId)) === 'family' ? interfaceAppUrl('family') : null
  if (family) return [family]
  const admin = commsAdminBaseUrl(config)
  const addresses = config.mode === 'local' ? [admin, ...localAdminOrigins()] : [admin]
  return [...new Set(addresses.filter(Boolean))]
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
