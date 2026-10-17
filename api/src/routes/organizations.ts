import { Prisma } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { recordStorageTransferUsage } from '@nessie/runtime'

import {
  type AuthorizedActionContext,
  evaluateOrganizationTheme,
  OrganizationSummarySchema,
  UpdateOrganizationRequestSchema,
} from '@nessie/schemas'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  renameUoaOrganization,
  resolveUoaRosterTeam,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
} from '../services/uoa-org-roster.js'
import {
  resolveOrganizationAdministrationAccess,
  type OrganizationAdministrationAccess,
} from '../services/uoa-organization-administration.js'
import { renameCachedUoaOrganization } from '../services/uoa-directory-cache.js'
import { loadUoaTeamDirectory } from '../services/auth.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import type { RouteDeps } from './types.js'

// Logos are served from a public, unauthenticated endpoint and rendered on the
// login screen, so restrict them to raster image types. This excludes SVG —
// which can carry scripts and would execute as XSS if the public endpoint were
// opened directly. The in-app cropper always produces image/png.
const SAFE_LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/**
 * `rosterDeps` is the injectable egress seam (pinned fetch + DNS) for the one
 * upstream call this file makes — renaming a UOA-bound organisation. Production
 * passes nothing; it mirrors `registerTeamMembersRoutes`.
 */
export const registerOrganizationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  rosterDeps: UoaRosterDeps = {},
  directoryDeps: UoaDirectoryRefreshDeps = {},
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  /**
   * Relay a rename to UnlikeOtherAI and answer with the name UOA stored, or
   * `null` once a refusal has been written to `reply`.
   *
   * A local-mode organisation (`externalOrgId` null — a no-IdP install or the
   * generic-OIDC shared org) has no upstream authority over its name, so it
   * keeps writing locally, byte-for-byte as before.
   */
  const renameOnUnlikeOtherAI = async (
    request: FastifyRequest,
    reply: FastifyReply,
    input: { actorContext: AuthorizedActionContext; name: string; organizationId: string },
  ): Promise<string | null> => {
    const organization = await prisma.organization.findUnique({
      where: { id: input.organizationId },
      select: { externalOrgId: true },
    })
    if (!organization?.externalOrgId) return input.name

    // The assertion UOA verifies names the caller's active org AND team, so the
    // relay needs the session team's UOA mapping — and it must be a mapping of
    // *this* organisation, never a team the session drifted onto.
    const team = await resolveUoaRosterTeam(prisma, {
      organizationId: input.organizationId,
      teamId: input.actorContext.tenant.teamId ?? input.actorContext.actionContext.teamId,
    })
    if (!team || team.externalOrgId !== organization.externalOrgId) {
      sendApiError(
        reply,
        403,
        'UOA_SESSION_REQUIRED',
        'This organisation is managed by UnlikeOtherAI. Sign in with UnlikeOtherAI and select '
          + 'this team to rename it.',
      )
      return null
    }

    try {
      return await renameUoaOrganization(
        team,
        input.name,
        withUoaRosterSubjectAssertion(
          team,
          input.actorContext.actionContext.uoaIdentity,
          rosterDeps,
        ),
      )
    } catch (error) {
      if (error instanceof UoaRosterIdentityError) {
        sendApiError(
          reply,
          403,
          'UOA_SESSION_REQUIRED',
          'This organisation is managed by UnlikeOtherAI. Sign in with UnlikeOtherAI and select '
            + 'this team to rename it.',
        )
        return null
      }
      if (error instanceof UoaRosterRejectedError) {
        // UOA re-resolves the caller's live capability and its own name rules,
        // so its refusal is the answer — never a reason to write locally.
        sendApiError(
          reply,
          error.statusCode === 403 || error.statusCode === 404 ? error.statusCode : 400,
          'ORGANIZATION_RENAME_REJECTED',
          'UnlikeOtherAI refused the rename. You may not have permission to rename this '
            + 'organisation there.',
        )
        return null
      }
      if (error instanceof UoaRosterUnavailableError) {
        request.log.warn({ err: error }, 'uoa organisation rename relay failed')
        sendApiError(
          reply,
          502,
          'UOA_DIRECTORY_UNAVAILABLE',
          'The UnlikeOtherAI directory is temporarily unavailable',
        )
        return null
      }
      throw error
    }
  }

  const requireOrganizationAdministrator = (
    reply: FastifyReply,
    access: OrganizationAdministrationAccess,
  ): boolean => {
    if (access.status === 'allowed') return true
    if (access.status === 'unavailable') {
      sendApiError(
        reply,
        503,
        'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
        'UnlikeOtherAI could not confirm organisation administrator access. Try again shortly.',
      )
      return false
    }
    sendApiError(
      reply,
      403,
      'ORGANIZATION_ADMIN_REQUIRED',
      'Organisation administrator access is required.',
    )
    return false
  }

  const organizationNameForResponse = async (
    organization: { externalOrgId: string | null; name: string | null },
    userId: string,
    organizationId: string,
    identity: AuthorizedActionContext['actionContext']['uoaIdentity'],
  ): Promise<string | null> => {
    if (!organization.externalOrgId) return organization.name
    if (!identity) return null
    const directory = await loadUoaTeamDirectory(prisma, userId, {
      providerType: 'uoa',
      organizationId,
      identity,
    }, directoryDeps)
    return directory.uoaTeams?.find(
      (team) => team.organizationId === organization.externalOrgId,
    )?.orgName ?? null
  }

  app.get('/api/organizations/current', { config: { sessionAuthority: 'organization' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId

    const organization = await prisma.organization.findUnique({ where: { id: organizationId } })
    if (!organization) {
      sendApiError(reply, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found')
      return reply
    }

    const membership = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    })
    const administration = await resolveOrganizationAdministrationAccess(
      { actorContext, localRole: membership?.role ?? null, organization },
      rosterDeps,
    )

    return createApiResponse(
      OrganizationSummarySchema.parse({
        id: organization.id,
        name: await organizationNameForResponse(
          organization,
          userId,
          organizationId,
          actorContext.actionContext.uoaIdentity,
        ),
        role: membership?.role ?? 'member',
        logoAttachmentId: organization.logoAttachmentId ?? null,
        stripImageMetadata: organization.stripImageMetadata,
        nameManagedExternally: organization.externalOrgId !== null,
        administration,
        theme: organization.theme ?? null,
      }),
    )
  })

  app.patch('/api/organizations/current', { config: { sessionAuthority: 'organization' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId

    const membership = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    })
    const organizationBinding = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { externalOrgId: true },
    })
    if (!organizationBinding) {
      sendApiError(reply, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found')
      return reply
    }
    const administration = await resolveOrganizationAdministrationAccess(
      { actorContext, localRole: membership?.role ?? null, organization: organizationBinding },
      rosterDeps,
    )
    if (!requireOrganizationAdministrator(reply, administration)) return reply

    const body = parseInput(UpdateOrganizationRequestSchema, request.body, reply)
    if (!body) return reply

    // The seeds are re-evaluated here, not trusted from the client: the admin
    // screen disables Save on a blocking check, but a palette whose text
    // cannot be read must not exist in the database whatever sent it. Checked
    // before the rename relay so an invalid palette never costs an upstream
    // round-trip.
    if (body.theme) {
      const evaluated = evaluateOrganizationTheme(body.theme)
      const blocking = evaluated.checks.find((check) => check.level === 'blocking')
      if (blocking) {
        sendApiError(reply, 400, 'INVALID_THEME', blocking.message, 'theme')
        return reply
      }
    }

    if (body.logoAttachmentId) {
      const attachment = await prisma.attachment.findUnique({
        where: { id: body.logoAttachmentId },
      })
      if (
        !attachment ||
        !(await isRelinkableAttachment(prisma, attachment)) ||
        !(await canAccessAttachment(prisma, attachment, {
          organizationId, teamId: selectedTeamIdOf(actorContext.tenant), userId,
        }))
      ) {
        sendApiError(
          reply,
          400,
          'INVALID_ATTACHMENT',
          'Logo attachment not found for this organisation',
        )
        return reply
      }
      if (!SAFE_LOGO_MIMES.has(attachment.mime)) {
        sendApiError(
          reply,
          400,
          'INVALID_ATTACHMENT',
          'Logo must be a PNG, JPEG, WebP or GIF image',
        )
        return reply
      }
    }

    // UOA-bound organization names are relayed, then returned from the accepted
    // response or bounded live directory. They are never written to this row.
    let acceptedName: string | undefined
    if (body.name !== undefined) {
      const relayed = await renameOnUnlikeOtherAI(request, reply, {
        actorContext,
        name: body.name,
        organizationId,
      })
      if (relayed === null) return reply
      acceptedName = relayed
      if (organizationBinding.externalOrgId) {
        renameCachedUoaOrganization(userId, organizationBinding.externalOrgId, relayed)
      }
    }

    // Each field is optional; only apply what was sent so a name-only PATCH
    // leaves the logo and metadata-stripping flag intact and vice versa.
    const changes = {
      ...(!organizationBinding.externalOrgId && body.name !== undefined
        ? { name: body.name }
        : {}),
      ...(body.logoAttachmentId !== undefined ? { logoAttachmentId: body.logoAttachmentId } : {}),
      ...(body.stripImageMetadata !== undefined
        ? { stripImageMetadata: body.stripImageMetadata }
        : {}),
      // `Prisma.DbNull` writes a SQL NULL — `null` on a Json column would
      // store the JSON literal `null`, which reads back as a palette.
      ...(body.theme !== undefined ? { theme: body.theme ?? Prisma.DbNull } : {}),
    }
    const organization = Object.keys(changes).length > 0
      ? await prisma.organization.update({ where: { id: organizationId }, data: changes })
      : await prisma.organization.findUnique({ where: { id: organizationId } })
    if (!organization) {
      sendApiError(reply, 404, 'ORGANIZATION_NOT_FOUND', 'Organization not found')
      return reply
    }

    return createApiResponse(
      OrganizationSummarySchema.parse({
        id: organization.id,
        name: acceptedName ?? await organizationNameForResponse(
          organization,
          userId,
          organizationId,
          actorContext.actionContext.uoaIdentity,
        ),
        role: membership?.role ?? 'member',
        logoAttachmentId: organization.logoAttachmentId ?? null,
        stripImageMetadata: organization.stripImageMetadata,
        nameManagedExternally: organization.externalOrgId !== null,
        administration,
        theme: organization.theme ?? null,
      }),
    )
  })

  // Public branding endpoint: the sign-in screen runs unauthenticated and is
  // instance state, not tenant state, so the organisation whose mark it carries
  // is designated by the instance operator (`nessie set-instance-brand`) — never
  // by an org admin, and never inferred from "the instance happens to hold one
  // organisation" (routinely false under per-UOA-org tenancy, and it handed one
  // tenant control of everybody's login screen). No designation and unset logos
  // return 404 so the client falls back to the static Nessie brand icon (an
  // `<img onError>`), mirroring GET /icon.png.
  app.get('/api/brand/logo', { config: { public: true } }, async (_request, reply) => {
    const startedAt = Date.now()
    const organization = await prisma.organization.findFirst({
      where: { instanceBrand: true, logoAttachmentId: { not: null } },
      orderBy: { createdAt: 'asc' },
    })
    if (!organization?.logoAttachmentId) {
      sendApiError(reply, 404, 'BRAND_LOGO_NOT_FOUND', 'No brand logo configured')
      return reply
    }

    const opened = await deps.fileService.openStream(
      organization.logoAttachmentId,
      organization.id,
    )
    if (!opened) {
      sendApiError(reply, 404, 'BRAND_LOGO_NOT_FOUND', 'No brand logo bytes found')
      return reply
    }

    // PATCH guarantees a safe raster MIME, but pin + nosniff defensively since
    // this is public and unauthenticated.
    const mime = SAFE_LOGO_MIMES.has(opened.attachment.mime) ? opened.attachment.mime : 'image/png'
    reply.header('content-type', mime)
    reply.header('x-content-type-options', 'nosniff')
    reply.header('cache-control', 'public, max-age=60')
    void recordStorageTransferUsage(prisma, {
      attribution: {
        organizationId: organization.id,
        actorId: 'public',
        actorType: 'system',
      },
      bytes: Number(opened.attachment.sizeBytes),
      latencyMs: Date.now() - startedAt,
      metadata: { attachmentId: opened.attachment.id, source: 'api.brand.logo' },
      operation: 'download',
    }).catch(() => undefined)
    return reply.send(opened.stream)
  })
}
