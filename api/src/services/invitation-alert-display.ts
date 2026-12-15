import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UserAlertRecord } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings, readUoaOrgMe,
  UoaOrgRequestRejectedError, type PinnedFetch, type ResolveHost,
  type UoaDelegatedIdentitySettings, type UoaAssuranceResolver } from '@nessie/runtime'
import { z } from 'zod'

export class InvitationAlertDisplayError extends Error {
  constructor(readonly statusCode: 403 | 503) {
    super(statusCode === 403 ? 'Invitation access could not be verified' : 'Invitation display is temporarily unavailable')
    this.name = 'InvitationAlertDisplayError'
  }
}

export type InvitationAlertDisplayDeps = {
  assuranceResolver?: UoaAssuranceResolver
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
  settings?: UoaDelegatedIdentitySettings | null
}

const id = z.string().min(1).refine(value => value === value.trim())
const label = z.string().min(1).nullable()
const pendingInvite = z.object({ inviteId: id, orgId: id, teamId: id,
  teamName: label, orgName: label.optional(), invitedBy: label.optional() })
const envelope = z.object({ ok: z.literal(true), org: z.object({ org_id: id,
  pending_invites: z.array(pendingInvite).max(10_000) }) })

/** `/org/me` is a complete authenticated recipient list, never a target-org roster. */
export const parseInvitationAlertDisplay = (payload: unknown, originalOrgId: string) => {
  const parsed = envelope.safeParse(payload)
  if (!parsed.success || parsed.data.org.org_id !== originalOrgId) throw new InvitationAlertDisplayError(503)
  const invites = new Map<string, z.infer<typeof pendingInvite>>()
  for (const invite of parsed.data.org.pending_invites) {
    if (invites.has(invite.inviteId)) throw new InvitationAlertDisplayError(503)
    invites.set(invite.inviteId, invite)
  }
  return invites
}

/** Called only after the alerts page admitted its recipient/org/selected-team scope. No writes or cache. */
export const projectInvitationAlertDisplay = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, alerts: readonly UserAlertRecord[],
  deps: InvitationAlertDisplayDeps = {},
): Promise<UserAlertRecord[]> => {
  const invitationAlerts = alerts.filter(alert => alert.kind === 'team_invitation')
  if (invitationAlerts.length === 0) return [...alerts]
  const organization = await prisma.organization.findUnique({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new InvitationAlertDisplayError(503)
  if (actor.actor.actorType !== 'user') throw new InvitationAlertDisplayError(403)
  const viewer = await prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { uoaSub: true } })
  const identity = actor.actionContext.uoaIdentity
  if (organization.externalOrgId === null) {
    if (viewer?.uoaSub !== null || identity) throw new InvitationAlertDisplayError(403)
    return [...alerts]
  }
  if (!identity || identity.tokenVersion === null
    || identity.organizationId !== organization.externalOrgId) throw new InvitationAlertDisplayError(403)
  if (viewer?.uoaSub !== identity.subject) throw new InvitationAlertDisplayError(403)
  if (invitationAlerts.some(alert => !alert.metadata)) throw new InvitationAlertDisplayError(503)
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) throw new InvitationAlertDisplayError(503)
  let payload: unknown
  try {
    payload = await readUoaOrgMe(settings, { organizationId: identity.organizationId,
      subject: identity.subject, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
      assuranceCredentialId: identity.assuranceCredentialId }, {
      assuranceResolver: deps.assuranceResolver,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.resolveHost ? { resolveHost: deps.resolveHost } : {}),
    })
  } catch (error) {
    throw new InvitationAlertDisplayError(error instanceof UoaOrgRequestRejectedError
      && [401, 403].includes(error.statusCode) ? 403 : 503)
  }
  const invites = parseInvitationAlertDisplay(payload, identity.organizationId)
  return alerts.map(alert => {
    if (alert.kind !== 'team_invitation') return alert
    const metadata = alert.metadata!
    const current = invites.get(metadata.inviteId)
    if (current && (current.orgId !== metadata.organizationId || current.teamId !== metadata.teamId)) {
      throw new InvitationAlertDisplayError(503)
    }
    return { ...alert, metadata: { ...metadata, teamName: current?.teamName ?? null,
      orgName: current?.orgName ?? null, invitedBy: current?.invitedBy ?? null } }
  })
}
