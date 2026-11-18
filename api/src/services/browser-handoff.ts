import type { PrismaClient } from '@prisma/client'
import type { TeamInterface, UoaSessionIdentity } from '@nessie/schemas'

import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { appOfOrigin } from '../lib/app-interface.js'
import type { AppConfig } from '../lib/server-context.js'
import type { BrowserSessionBinding } from './browser-session-proof.js'
import { isPathAddressableTeamSlug, soleTeamInOrganisation } from './tenant-host-address.js'
import { organisationHasTenantHost, resolveTeamAppUrl, teamHasTenantHost } from './team-app-address.js'
import { LEGAL_TENANT_LABEL, parseTenantHost } from './tenant-host-parser.js'
import { readActorUoaTeams } from './tenant-host-team-access.js'
import { issueTenantSessionHandoff, tenantHandoffUrl, type HandoffTeam } from './tenant-session-handoff.js'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'
import { resolveUoaOrgHost, resolveUoaTeamHost, UoaRosterUnavailableError,
  type UoaRosterDeps } from './uoa-org-roster.js'

/**
 * The one way a sign-in is carried to another origin (docs/standards/team-hosts.md,
 * "The selected sign-in follows a browser across origins"). `POST
 * /api/auth/tenant-handoff` answers it on request; the UOA code exchange and the
 * UOA team switch answer it inside their own response when the browser asked,
 * so the client does not spend another admitted request learning a fact the
 * server already holds.
 */

const MAX_TARGET_LENGTH = 4096

export type BrowserHandoffPolicy = {
  allowedCorsOrigins: Set<string>
  mode: AppConfig['mode']
  teamHostBaseDomain: string | undefined
}

export type BrowserHandoffDeps = BrowserHandoffPolicy & {
  authSecret: string
  prisma: PrismaClient
  rosterDeps?: UoaRosterDeps
  directoryDeps?: UoaDirectoryRefreshDeps
}

export type HandoffActor = {
  identity: UoaSessionIdentity | undefined
  /** The local organisation of the session's active team. */
  organizationId: string
  userId: string
  /** The app the session belongs to: it is carried only to that app's addresses. Absent is work. */
  app?: TeamInterface
}

/** `tenant` says whether the refused target was a tenant address or no permitted origin at all. */
export type HandoffTargetVerdict = { held: true; team: HandoffTeam | null } | { held: false; tenant: boolean }

/**
 * A target a handoff may name: a credential-free permitted origin, `https:`
 * outside local mode. `originOnly` additionally requires the exact origin text,
 * which is what `POST /api/auth/tenant-handoff` accepts.
 */
export const readHandoffTarget = (
  raw: string, policy: BrowserHandoffPolicy, { originOnly }: { originOnly: boolean },
): URL | null => {
  if (raw.length > MAX_TARGET_LENGTH) return null
  let target: URL
  try { target = new URL(raw) } catch { return null }
  if ((originOnly && target.origin !== raw) || target.username || target.password
    || !['http:', 'https:'].includes(target.protocol)
    || (policy.mode !== 'local' && target.protocol !== 'https:')
    || !isOriginAllowed({ allowedOrigins: policy.allowedCorsOrigins, mode: policy.mode,
      origin: target.origin, teamHostBaseDomain: policy.teamHostBaseDomain })) return null
  return target
}

const holds = (teams: ReadonlyArray<{ organizationId: string; teamId: string }>, team: HandoffTeam): boolean =>
  teams.some((entry) => entry.organizationId === team.externalOrgId && entry.teamId === team.externalTeamId)

/**
 * Whether this person's live UOA directory holds what the target names, and
 * which team that is. A team host names its team; with `pathTeam`, the first
 * path segment on an organisation's address is the team (`<org>.<base>/<team>`),
 * and a bare organisation root is the person's sole team there or, with
 * several, the portal (held, no team). Without `pathTeam` an organisation's
 * address verifies only the organisation. Throws `UoaRosterUnavailableError`
 * when UOA cannot answer.
 */
export const verifyHandoffTarget = async (
  target: URL, actor: HandoffActor, deps: BrowserHandoffDeps, { pathTeam }: { pathTeam: boolean },
): Promise<HandoffTargetVerdict> => {
  const tenant = parseTenantHost(target.hostname, deps.teamHostBaseDomain)
  // Never across apps: the other app's address is not one this session is signed in at.
  const targetApp = appOfOrigin(target.origin)
  if (targetApp !== null && targetApp !== (actor.app ?? 'work')) return { held: false, tenant: Boolean(tenant) }
  if (!tenant) {
    return deps.allowedCorsOrigins.has(target.origin) ? { held: true, team: null } : { held: false, tenant: false }
  }
  const unavailable = { held: false, tenant: true } as const
  const teams = await readActorUoaTeams(deps.prisma, actor, deps.directoryDeps)
  const segment = tenant.kind === 'organisation' && pathTeam ? (target.pathname.split('/')[1] ?? '').toLowerCase() : ''
  if (tenant.kind === 'organisation' && segment
    && (!LEGAL_TENANT_LABEL.test(segment) || !isPathAddressableTeamSlug(segment))) return unavailable
  const teamSlug = tenant.kind === 'team' ? tenant.teamSlug : segment
  if (teamSlug) {
    const team = await resolveUoaTeamHost({ orgSlug: tenant.orgSlug, teamSlug }, deps.rosterDeps)
    // A family's generated address is never a destination (team-app-address.ts).
    return team && holds(teams, team) && await teamHasTenantHost(deps.prisma, team.externalTeamId)
      ? { held: true, team: { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId } }
      : unavailable
  }
  const organisation = await resolveUoaOrgHost({ orgSlug: tenant.orgSlug }, deps.rosterDeps)
  if (!organisation || !teams.some((entry) => entry.organizationId === organisation.externalOrgId)
    || !await organisationHasTenantHost(deps.prisma, organisation.externalOrgId)) {
    return unavailable
  }
  return { held: true, team: pathTeam ? soleTeamInOrganisation(teams, organisation.externalOrgId) : null }
}

/** The proof is bound to the exact origin, person, session, family, epoch and slot. */
export const mintTenantHandoffProof = (
  session: BrowserSessionBinding, targetOrigin: string, team: HandoffTeam | null, secret: string,
  teamPath?: string | null,
): string => issueTenantSessionHandoff({ ...session, targetOrigin,
  ...(team ? { team, ...(teamPath !== undefined ? { teamPath } : {}) } : {}) }, secret)

const handoffAddress = (target: URL, session: BrowserSessionBinding, team: HandoffTeam | null,
  deps: BrowserHandoffDeps) => {
  const organisationPath = parseTenantHost(target.hostname, deps.teamHostBaseDomain)?.kind === 'organisation'
  const segment = target.pathname.split('/')[1] ?? ''
  const teamPath = organisationPath ? (segment ? `/${segment}` : '') : null
  return { url: tenantHandoffUrl(target.href,
    mintTenantHandoffProof(session, target.origin, team, deps.authSecret, teamPath)) }
}

/**
 * The exchange's answer to `browserHandoff.targetUrl`: the validated target
 * with its proof fragment, or null — a malformed, unheld or unverifiable
 * target, or a session that is not UOA's — so the client takes its existing
 * path. Nothing here refuses the sign-in itself.
 */
export const issueBrowserHandoffFor = async (
  input: { session: BrowserSessionBinding; actor: HandoffActor; targetUrl: string },
  deps: BrowserHandoffDeps,
): Promise<{ url: string } | null> => {
  if (!input.actor.identity) return null
  const target = readHandoffTarget(input.targetUrl, deps, { originOnly: false })
  if (!target) return null
  try {
    const verdict = await verifyHandoffTarget(target, input.actor, deps, { pathTeam: true })
    return verdict.held ? handoffAddress(target, input.session, verdict.team, deps) : null
  } catch (error) {
    if (error instanceof UoaRosterUnavailableError) return null
    throw error
  }
}

/**
 * The answer to "where does this session's team live": the team's path address
 * on `/channels`, as `GET /api/hosts/address?shape=path` names it (for a
 * family, the family address's `/app/channels`), with a
 * proof for the session just issued. A completed UOA team switch asks with
 * `browserHandoff: true` and a UOA code exchange with `activeTeamHandoff`; in
 * both the team is the one UOA's own answer selected, which is the proof that
 * it is held. Null when the team has no address.
 */
export const issueTeamAddressHandoff = async (
  input: { session: BrowserSessionBinding; team: HandoffTeam; app?: TeamInterface },
  deps: BrowserHandoffDeps,
): Promise<{ url: string } | null> => {
  try {
    const teamUrl = await resolveTeamAppUrl(deps, input.team.externalTeamId)
    const target = teamUrl ? readHandoffTarget(`${teamUrl}/channels`, deps, { originOnly: false }) : null
    // A team that lives at the other app's address is not where this session goes.
    const targetApp = target ? appOfOrigin(target.origin) : null
    if (targetApp !== null && targetApp !== (input.app ?? 'work')) return null
    return target ? handoffAddress(target, input.session, input.team, deps) : null
  } catch (error) {
    if (error instanceof UoaRosterUnavailableError) return null
    throw error
  }
}
