import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { createAuthControlAdmitter, getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, loadUoaDelegatedIdentitySettings, readUoaOrgMe, withTeamAuthority, withoutTeamAuthority,
  type TeamAdmission, type TeamAdmissionDependencies } from '@nessie/runtime'
import type { AuthProviderConfig } from '@nessie/config'
import { z } from 'zod'

import { resolveExternalTeamSelection } from './identity-display.js'
import { confirmUoaDirectServiceAccess } from './uoa-billing-client.js'
import { verifiedUoaExchangeLifetime, type UoaSessionExchange } from './uoa-session.js'

type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>
const bindingSchema = z.object({ userId: z.string().uuid(), subjectVersion: z.string().regex(/^\d+$/),
  organizationId: z.string().uuid(), teamId: z.string().uuid(), intentId: z.string().uuid(),
  intentFence: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
const organizationRole = z.enum(['owner', 'admin', 'member'])
const teamRole = z.enum(['owner', 'admin', 'member', 'lead'])
const liveSchema = z.object({ org: z.object({ org_id: z.string(), teams: z.array(z.string()),
  org_role: organizationRole, team_roles: z.record(teamRole),
}).passthrough() }).passthrough()

/** The actual confidential exchange, never a copied token/identity DTO, owns this binding intent. */
export const bindOriginalUoaExchange = async (input: {
  exchange: UoaSessionExchange
  provider: AuthProviderConfig
  deps?: Dependencies
  handoff?: Readonly<{ original: TeamAdmission; target: Readonly<{ organizationId: string; teamId: string }>;
    expiresAt: number }>
}) => {
  if (input.provider.type !== 'uoa' || !input.provider.enabled) throw new TeamScopeError()
  const exchange = input.exchange
  const lifetime = verifiedUoaExchangeLifetime(exchange)
  const settings = input.deps?.settings === undefined ? loadUoaDelegatedIdentitySettings() : input.deps.settings
  if (!settings) throw new TeamScopeError('The confidential UnlikeOtherAI configuration is required.')
  const target = resolveExternalTeamSelection(exchange.identity.team)
  if (!target.organizationId || !target.teamId) throw new TeamScopeError()
  const identity = Object.freeze({ subject: exchange.identity.externalSubject,
    organizationId: target.organizationId, teamId: target.teamId, tokenVersion: exchange.identity.uoaTokenVersion })
  const original = input.handoff?.original
  const retainOriginal = async () => {
    if (!original) return
    const current = await withoutTeamAuthority(() => withTeamAuthority(original, freshTeamAuthority))
    if (current.scope.authorityKind !== 'human_session' || current.control.kind !== 'interactive_session'
      || current.scope.authorityRef !== original.scope.authorityRef
      || current.scope.authorityFence !== original.scope.authorityFence
      || current.scope.principalId !== original.scope.principalId
      || current.scope.subjectVersion !== original.scope.subjectVersion
      || current.scope.organizationId !== original.scope.organizationId
      || current.scope.teamId !== original.scope.teamId
      || !current.uoaIdentity || current.uoaIdentity.subject !== identity.subject
      || identity.tokenVersion < current.uoaIdentity.tokenVersion
      || input.handoff!.target.organizationId !== identity.organizationId
      || input.handoff!.target.teamId !== identity.teamId
      || input.handoff!.expiresAt <= Date.now()) {
      throw new TeamScopeError('The original Team handoff changed.')
    }
  }
  const verifyExchange = async () => {
    if (verifiedUoaExchangeLifetime(exchange) !== lifetime || lifetime.accessExpiresAt <= Date.now()) {
      throw new TeamScopeError('The original issuer exchange expired.')
    }
    await retainOriginal()
    const live = liveSchema.parse(await readUoaOrgMe(settings, identity, input.deps))
    if (live.org.org_id !== identity.organizationId || !live.org.teams.includes(identity.teamId)
      || !live.org.team_roles[identity.teamId] || lifetime.accessExpiresAt <= Date.now()) {
      throw new TeamScopeError('The original issuer Team is unavailable.')
    }
    await retainOriginal()
    return live.org.org_role
  }
  // Direct service access is independently fresh; no saved account link or
  // another human's management role supplies billing or directory authority.
  await verifyExchange()
  await confirmUoaDirectServiceAccess({ organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, userId: identity.subject }, input.deps)
  const intent = Object.freeze({ id: randomUUID(), fence: randomBytes(32).toString('hex') })
  const controls = createAuthControlAdmitter({ verify: async (proof) => {
    if (proof !== intent) throw new TeamScopeError('The private issuer intent is required.')
    const role = await verifyExchange()
    return { kind: 'verified_uoa_binding', issuerId: 'nessie.uoa.exchange.v1',
      authorityRef: intent.id, authorityFence: intent.fence,
      externalOrganizationId: identity.organizationId, externalTeamId: identity.teamId,
      uoaSubject: identity.subject, uoaTokenVersion: String(identity.tokenVersion), uoaOrganizationRole: role,
      evidenceDigest: createHash('sha256').update(exchange.accessToken).digest('hex'),
      expiresAt: Math.min(Date.now() + 30_000, lifetime.accessExpiresAt, input.handoff?.expiresAt ?? Infinity) }
  } })
  const control = () => controls.admit(intent)
  const binding = bindingSchema.parse(await getAuthControl().bindVerifiedTeam(await control(), {
    providerId: input.provider.providerId, issuerExpiresAt: new Date(lifetime.refreshExpiresAt).toISOString(),
  }))
  if (binding.intentId !== intent.id || binding.intentFence !== intent.fence
    || (original && (binding.userId !== original.scope.principalId
      || binding.subjectVersion !== original.scope.subjectVersion))) throw new TeamScopeError()
  await verifyExchange()
  return Object.freeze({ binding, control, identity, settings, lifetime })
}
