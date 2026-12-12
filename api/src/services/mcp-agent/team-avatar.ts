import type { AgentAccessCredential, PrismaClient } from '@prisma/client'
import { isAgentGrantReference, requestUoaOrganization, resolveUoaAssuranceReference,
  signUoaSubjectAssertion, UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { ALLOWED_AVATAR_UPLOAD_TYPES, avatarUploadForm, MAX_AVATAR_UPLOAD_BYTES, type UoaAvatarUpload } from '../uoa-avatar.js'
import { agentGrantSettings, type AgentGrantDeps } from './agent-connection-grant.js'
import { replayableUoaIdentity } from './agent-credential.js'

const grantRequired = () => ({ code: 'TEAM_AVATAR_CONSENT_REQUIRED',
  error: 'Reconnect this program and allow it to replace the avatar for this team.' })
const unavailable = () => ({ code: 'TEAM_AVATAR_UNAVAILABLE',
  error: 'UnlikeOtherAI could not confirm the upload. Wait before retrying.' })

const uploadResult = z.object({ ok: z.literal(true), avatar: z.object({
  source: z.literal('uploaded'),
  content_type: z.string().refine(type => ALLOWED_AVATAR_UPLOAD_TYPES.has(type)),
  size_bytes: z.number().int().positive().max(MAX_AVATAR_UPLOAD_BYTES),
  updated_at: z.string().datetime({ offset: true }),
}) })

export const replaceAgentTeamAvatar = async (
  prisma: Pick<PrismaClient, 'uoaAssuranceCredential'>, deps: AgentGrantDeps,
  credential: Pick<AgentAccessCredential, 'id' | 'userId' | 'allTeams' | 'organizationId' | 'teamId' | 'uoaIdentity'>,
  actor: AuthorizedActionContext, image: UoaAvatarUpload,
) => {
  const identity = actor.actionContext.uoaIdentity
  const original = replayableUoaIdentity(credential.uoaIdentity)
  if (credential.allTeams || actor.actionContext.agentCredentialId !== credential.id
    || actor.actor.actorId !== credential.userId || actor.tenant.organizationId !== credential.organizationId
    || actor.tenant.teamId !== credential.teamId || !identity?.assuranceCredentialId || identity.tokenVersion === null
    || !original || identity.assuranceCredentialId !== original.assuranceCredentialId
    || identity.organizationId !== original.organizationId
    || identity.teamId !== original.teamId) return grantRequired()

  const settings = agentGrantSettings(deps)
  if (!settings) return unavailable()
  const custody = await prisma.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId },
    select: { kind: true, allTeams: true, teamAvatarUpload: true } })
  if (custody?.kind !== 'agent_grant' || custody.allTeams || !custody.teamAvatarUpload) return grantRequired()

  const path = '/org/organisations/' + encodeURIComponent(identity.organizationId)
    + '/teams/' + encodeURIComponent(identity.teamId) + '/avatar'
  const scope = { ...identity, tokenVersion: identity.tokenVersion }
  try {
    const reference = await resolveUoaAssuranceReference({ ...scope, clientDomain: settings.sourceDomain },
      settings.assuranceResolver)
    if (!reference || !isAgentGrantReference(reference)) return grantRequired()
    const assertion = signUoaSubjectAssertion(settings, scope, new URL(path, settings.authBaseUrl).href, reference)
    const result = uploadResult.safeParse(await requestUoaOrganization(settings, path, {
      method: 'PUT', multipart: avatarUploadForm(image),
    }, { ...deps.request, subjectAssertion: assertion }))
    if (!result.success) return unavailable()
    const avatar = result.data.avatar
    return { contentType: avatar.content_type, sizeBytes: avatar.size_bytes, updatedAt: avatar.updated_at }
  } catch (error) {
    if (error instanceof UoaOrgRequestUnavailableError) return unavailable()
    if (!(error instanceof UoaOrgRequestRejectedError)) throw error
    if (error.statusCode === 401 || error.upstreamCode === 'SSO_TEAM_REAUTH_REQUIRED') return grantRequired()
    if (error.statusCode === 403) return { code: 'TEAM_AVATAR_ACCESS_DENIED',
      error: 'UnlikeOtherAI denied access. Check your membership and permission to manage this team.' }
    if (error.statusCode === 400 || error.statusCode === 413) return { code: 'TEAM_AVATAR_IMAGE_INVALID',
      error: 'Send a PNG, JPEG or WebP image up to 1 MiB.' }
    if (error.statusCode === 429) return { code: 'TEAM_AVATAR_RATE_LIMITED',
      error: 'Too many avatar uploads. Wait before retrying.',
      ...(error.retryAfterMs && Number.isFinite(error.retryAfterMs)
        ? { retryAfterSeconds: Math.ceil(error.retryAfterMs / 1_000) } : {}) }
    return unavailable()
  }
}
