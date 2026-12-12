import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import AdmZip from 'adm-zip'
import { parseOrganizationId, ThemeChoiceSchema, ThemeSettingsSchema, exampleCustomTheme } from '@nessie/schemas'
import { teamScope, UoaRosterUnavailableError, UoaRosterIdentityError, UoaRosterRejectedError } from '@nessie/team-admin'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { themePermissions } from '../services/custom-theme-access.js'
import { readThemeArchive, ThemeArchiveError } from '../services/custom-theme-archive.js'
import { mutateThemes, readThemeSettings, ThemeCatalogError } from '../services/custom-themes.js'
import { announceAppearance } from '../services/appearance-notification.js'
import type { RouteDeps } from './types.js'

const scope = z.enum(['team', 'organization'])
const archive = z.string().max(175000).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Choose a ZIP file.')
const upload = z.object({ archive, scope, makeDefault: z.boolean() }).strict()
const defaults = z.object({ scope, value: ThemeChoiceSchema.nullable() }).strict()
const deletion = z.object({ scope, id: z.string().uuid() }).strict()

export const registerCustomThemeRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const notifyCatalog = (level: 'team' | 'organization', organizationId: string, teamId: string) =>
    announceAppearance(deps.realtimeHub, level === 'team' ? teamScope(organizationId, teamId)
      : { kind: 'organization', organizationId: parseOrganizationId(organizationId) }, 'catalog')
  const failure = (reply: Parameters<RouteDeps['requireActorContext']>[1], error: unknown) => {
    if (error instanceof ThemeArchiveError || error instanceof ThemeCatalogError) {
      sendApiError(reply, error instanceof ThemeCatalogError ? error.status : 400, 'INVALID_THEME', error.message)
      return reply
    }
    if (error instanceof UoaRosterUnavailableError) {
      sendApiError(reply, 503, 'THEME_ACCESS_UNAVAILABLE', 'Could not verify theme permissions. Try again.')
      return reply
    }
    if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterRejectedError) {
      sendApiError(reply, 403, 'THEME_ACCESS_DENIED', 'Theme access was refused.'); return reply
    }
    throw error
  }
  app.get('/api/v1/identity/themes', { config: { billingRecovery: true } }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    try {
      const access = await themePermissions(deps, actor)
      return createApiResponse(ThemeSettingsSchema.parse(await readThemeSettings(deps.prisma,
        actor.tenant.organizationId, access.teamId, access)))
    } catch (error) { return failure(reply, error) }
  })
  app.get('/api/v1/identity/themes/example', async (request, reply) => {
    if (!deps.requireActorContext(request, reply)) return reply
    const zip = new AdmZip()
    zip.addFile('theme.json', Buffer.from(JSON.stringify(exampleCustomTheme(), null, 2)))
    return createApiResponse({ archive: zip.toBuffer().toString('base64') })
  })
  app.post('/api/v1/identity/themes/preview', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(z.object({ archive }).strict(), request.body, reply)
    if (!body) return reply
    try {
      const access = await themePermissions(deps, actor)
      if (!access.canManageTeam && !access.canManageOrganization) throw new ThemeCatalogError(403, 'Theme administrator access is required.')
      return createApiResponse(readThemeArchive(Buffer.from(body.archive, 'base64')))
    } catch (error) { return failure(reply, error) }
  })
  app.post('/api/v1/identity/themes', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(upload, request.body, reply)
    if (!body) return reply
    try {
      const access = await themePermissions(deps, actor)
      if (!(body.scope === 'team' ? access.canManageTeam : access.canManageOrganization)) throw new ThemeCatalogError(403, 'Theme administrator access is required.')
      await mutateThemes(deps.prisma, actor, access.teamId, {
        ...body, kind: 'upload', ...readThemeArchive(Buffer.from(body.archive, 'base64')),
      })
      await notifyCatalog(body.scope, actor.tenant.organizationId, access.teamId)
      return acknowledge()
    } catch (error) { return failure(reply, error) }
  })
  app.put('/api/v1/identity/themes/default', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(defaults, request.body, reply)
    if (!body) return reply
    try {
      const access = await themePermissions(deps, actor)
      if (!(body.scope === 'team' ? access.canManageTeam : access.canManageOrganization)) throw new ThemeCatalogError(403, 'Theme administrator access is required.')
      await mutateThemes(deps.prisma, actor, access.teamId, { ...body, kind: 'default' })
      await notifyCatalog(body.scope, actor.tenant.organizationId, access.teamId)
      return acknowledge()
    } catch (error) { return failure(reply, error) }
  })
  app.delete('/api/v1/identity/themes/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ id: z.string().uuid() }).strict(), request.params, reply)
    const query = parseInput(z.object({ scope }).strict(), request.query, reply)
    if (!params || !query) return reply
    const body = deletion.parse({ ...params, ...query })
    try {
      const access = await themePermissions(deps, actor)
      if (!(body.scope === 'team' ? access.canManageTeam : access.canManageOrganization)) throw new ThemeCatalogError(403, 'Theme administrator access is required.')
      await mutateThemes(deps.prisma, actor, access.teamId, { ...body, kind: 'delete' })
      await notifyCatalog(body.scope, actor.tenant.organizationId, access.teamId)
      return acknowledge()
    } catch (error) { return failure(reply, error) }
  })
}
