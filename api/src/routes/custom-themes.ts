import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaOrgMeRequestScope } from '@nessie/runtime'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import AdmZip from 'adm-zip'
import { ThemeChoiceSchema, ThemeSettingsSchema, exampleCustomTheme } from '@nessie/schemas'
import { UoaRosterUnavailableError, UoaRosterIdentityError, UoaRosterRejectedError } from '@nessie/team-admin'
import { parseInput, createApiResponse, sendApiError } from '../lib/api.js'
import { themePermissions } from '../services/custom-theme-access.js'
import { readThemeArchive, ThemeArchiveError } from '../services/custom-theme-archive.js'
import { mutateThemes, readThemeSettings, ThemeCatalogError } from '../services/custom-themes.js'
import type { RouteDeps } from './types.js'

const scope = z.enum(['team', 'organization'])
const archive = z.string().max(175000).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Choose a ZIP file.')
const upload = z.object({ archive, scope, makeDefault: z.boolean() }).strict()
const defaults = z.object({ scope, value: ThemeChoiceSchema.nullable() }).strict()
const deletion = z.object({ scope, id: z.string().uuid() }).strict()

export const registerCustomThemeRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  app.get('/api/themes', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    try {
      return createApiResponse(await readCurrentThemes(deps, { actor }))
    } catch (error) { return sendThemeFailure(reply, error) }
  })
  app.get('/api/themes/example', async (request, reply) => {
    if (!deps.requireActorContext(request, reply)) return reply
    const zip = new AdmZip()
    zip.addFile('theme.json', Buffer.from(JSON.stringify(exampleCustomTheme(), null, 2)))
    return createApiResponse({ archive: zip.toBuffer().toString('base64') })
  })
  app.post('/api/themes/preview', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(z.object({ archive }).strict(), request.body, reply)
    if (!body) return reply
    try {
      const access = await themePermissions(deps, actor)
      if (!access.canManageTeam && !access.canManageOrganization) throw new ThemeCatalogError(403, 'Theme administrator access is required.')
      return createApiResponse(readThemeArchive(Buffer.from(body.archive, 'base64')))
    } catch (error) { return sendThemeFailure(reply, error) }
  })
  app.post('/api/themes', async (request, reply) => {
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
      return createApiResponse({ ok: true })
    } catch (error) { return sendThemeFailure(reply, error) }
  })
  app.put('/api/themes/default', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const body = parseInput(defaults, request.body, reply)
    if (!body) return reply
    try {
      const access = await themePermissions(deps, actor)
      if (!(body.scope === 'team' ? access.canManageTeam : access.canManageOrganization)) throw new ThemeCatalogError(403, 'Theme administrator access is required.')
      await mutateThemes(deps.prisma, actor, access.teamId, { ...body, kind: 'default' })
      return createApiResponse({ ok: true })
    } catch (error) { return sendThemeFailure(reply, error) }
  })
  app.delete('/api/themes/:id', async (request, reply) => {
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
      return createApiResponse({ ok: true })
    } catch (error) { return sendThemeFailure(reply, error) }
  })
}

export const readCurrentThemes = async (deps: RouteDeps,
  input: { actor: AuthorizedActionContext; uoaReadScope?: UoaOrgMeRequestScope },
) => {
  const access = await themePermissions(deps, input.actor,
    { uoaReadScope: input.uoaReadScope ?? requestUoaReadOf(input.actor) })
  return ThemeSettingsSchema.parse(await readThemeSettings(deps.prisma,
    input.actor.tenant.organizationId, access.teamId, access))
}

export const themeFailureOf = (error: unknown) => {
  if (error instanceof ThemeArchiveError || error instanceof ThemeCatalogError) {
    return { status: error instanceof ThemeCatalogError ? error.status : 400,
      code: 'INVALID_THEME', message: error.message }
  }
  if (error instanceof UoaRosterUnavailableError) {
    return { status: 503, code: 'THEME_ACCESS_UNAVAILABLE',
      message: 'Could not verify theme permissions. Try again.' }
  }
  if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterRejectedError) {
    return { status: 403, code: 'THEME_ACCESS_DENIED', message: 'Theme access was refused.' }
  }
  return null
}

export const sendThemeFailure = (reply: Parameters<RouteDeps['requireActorContext']>[1], error: unknown) => {
  const failure = themeFailureOf(error)
  if (!failure) throw error
  sendApiError(reply, failure.status, failure.code, failure.message)
  return reply
}
