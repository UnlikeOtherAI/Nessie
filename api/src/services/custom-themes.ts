import { randomUUID } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'
import {
  THEME_CATALOG_KEY, ThemeCatalogSchema, CUSTOM_THEME_LIMIT, CUSTOM_THEME_CATALOG_MAX_BYTES,
  OrganizationThemeSchema,
  type ThemeSettings, type ThemeChoice, type CustomThemeUpload, type AuthorizedActionContext,
  type MeResponse,
} from '@nessie/schemas'
import { emitAuditEvent } from './audit.js'

type Scope = 'organization' | 'team'
type Catalog = ReturnType<typeof ThemeCatalogSchema.parse>
const empty = (): Catalog => ({ themes: [], default: null })
export class ThemeCatalogError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
const readCatalog = async (db: Prisma.TransactionClient, organizationId: string, teamId: string | null) => {
  const row = await db.scopedSetting.findFirst({ where: { organizationId, teamId,
    scope: teamId ? 'team' : 'organization', key: THEME_CATALOG_KEY } })
  return { row, catalog: row?.value ? ThemeCatalogSchema.parse(row.value) : empty() }
}
export const readThemeSettings = async (
  db: Prisma.TransactionClient, organizationId: string, teamId: string,
  permissions: Pick<ThemeSettings, 'canManageOrganization' | 'canManageTeam'>,
): Promise<ThemeSettings> => {
  const [org, team, organization] = await Promise.all([
    readCatalog(db, organizationId, null), readCatalog(db, organizationId, teamId),
    db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { theme: true } }),
  ])
  return { themes: [...org.catalog.themes, ...team.catalog.themes],
    organizationDefault: org.catalog.default, teamDefault: team.catalog.default,
    effectiveDefault: team.catalog.default ?? org.catalog.default ?? (organization.theme ? 'organization' : 'nessie'),
    canManageOrganization: permissions.canManageOrganization, canManageTeam: permissions.canManageTeam }
}

/**
 * Resolves the live startup appearance for `/api/auth/me` and `/api/auth/refresh`
 * in one parallel read, sending only the active uploaded theme when selected.
 */
export const readStartupAppearance = async (
  db: Prisma.TransactionClient,
  organizationId: string,
  teamId: string,
  requestedTheme?: unknown,
): Promise<NonNullable<MeResponse['startupAppearance']> | undefined> => {
  if (typeof db.scopedSetting?.findFirst !== 'function' || typeof db.organization?.findUnique !== 'function') {
    return undefined
  }
  const [org, team, organization] = await Promise.all([
    readCatalog(db, organizationId, null),
    readCatalog(db, organizationId, teamId),
    db.organization.findUnique({ where: { id: organizationId }, select: { theme: true } }),
  ])
  if (!organization) return undefined
  const parsedOrgTheme = organization.theme ? OrganizationThemeSchema.safeParse(organization.theme) : null
  const organizationTheme = parsedOrgTheme?.success ? parsedOrgTheme.data : null
  const effectiveDefault: ThemeChoice = team.catalog.default
    ?? org.catalog.default
    ?? (organizationTheme ? 'organization' : 'nessie')
  const allThemes = [...org.catalog.themes, ...team.catalog.themes]
  const findCustom = (choice: unknown) => (typeof choice === 'string' && choice.startsWith('custom:')
    ? allThemes.find((theme) => `custom:${theme.id}` === choice) ?? null
    : null)
  const needsDefaultCustom = !requestedTheme
    || requestedTheme === 'team-default'
    || (typeof requestedTheme === 'string' && requestedTheme.startsWith('custom:'))
  const activeCustomTheme = findCustom(requestedTheme)
    ?? (needsDefaultCustom ? findCustom(effectiveDefault) : null)
  return {
    effectiveDefault,
    organizationTheme,
    ...(activeCustomTheme ? { activeCustomTheme } : { activeCustomTheme: null }),
  }
}
export type ThemeMutation =
  | ({ kind: 'upload'; scope: Scope; makeDefault: boolean } & CustomThemeUpload)
  | { kind: 'default'; scope: Scope; value: ThemeChoice | null }
  | { kind: 'delete'; scope: Scope; id: string }

/** One organisation lock covers catalog writes and cross-team reference cleanup. */
export const mutateThemes = async (prisma: PrismaClient, actorContext: AuthorizedActionContext,
  teamId: string, mutation: ThemeMutation): Promise<void> => {
  const organizationId = actorContext.tenant.organizationId
  await prisma.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`themes:${organizationId}`}, 0))`
    const targetTeam = mutation.scope === 'team' ? teamId : null
    const { row, catalog } = await readCatalog(db, organizationId, targetTeam)
    let resourceId = targetTeam ?? organizationId
    if (mutation.kind === 'upload') {
      if (catalog.themes.length >= CUSTOM_THEME_LIMIT) throw new ThemeCatalogError(400, 'Delete a theme before uploading another (20 per scope).')
      const id = randomUUID()
      catalog.themes.push({ id, manifest: mutation.manifest, scope: mutation.scope,
        ...(mutation.logos ? { logos: mutation.logos } : {}) })
      resourceId = id
      if (mutation.makeDefault) catalog.default = `custom:${id}`
    } else if (mutation.kind === 'default') {
      const value = mutation.value
      if (value === 'team-default') throw new ThemeCatalogError(400, 'Choose a theme or inherit the default.')
      if (value?.startsWith('custom:')) {
        const available = mutation.scope === 'organization' ? catalog.themes
          : [...(await readCatalog(db, organizationId, null)).catalog.themes, ...catalog.themes]
        if (!available.some((theme) => `custom:${theme.id}` === value)) throw new ThemeCatalogError(404, 'Theme not found.')
      }
      catalog.default = value
    } else {
      if (!catalog.themes.some((theme) => theme.id === mutation.id)) throw new ThemeCatalogError(404, 'Theme not found.')
      resourceId = mutation.id
      catalog.themes = catalog.themes.filter((theme) => theme.id !== mutation.id)
      const deleted = `custom:${mutation.id}`
      if (catalog.default === deleted) catalog.default = null
      if (mutation.scope === 'organization') {
        const teams = await db.scopedSetting.findMany({ where: { organizationId, scope: 'team', key: THEME_CATALOG_KEY } })
        for (const team of teams) {
          const value = ThemeCatalogSchema.parse(team.value)
          if (value.default !== deleted) continue
          value.default = null
          await db.scopedSetting.update({ where: { id: team.id },
            data: { value, updatedByUserId: actorContext.actor.actorId } })
        }
      }
    }
    if (Buffer.byteLength(JSON.stringify(catalog)) > CUSTOM_THEME_CATALOG_MAX_BYTES) {
      throw new ThemeCatalogError(400, 'This scope has reached its 3 MiB theme limit.')
    }
    const data = { value: catalog, updatedByUserId: actorContext.actor.actorId }
    if (row) await db.scopedSetting.update({ where: { id: row.id }, data })
    else await db.scopedSetting.create({ data: { ...data, organizationId, teamId: targetTeam,
      scope: mutation.scope, key: THEME_CATALOG_KEY } })
    await emitAuditEvent(db, { actorContext, action: 'organization.updated', resourceType: 'theme',
      resourceId, outcome: 'success', metadata: { operation: mutation.kind, scope: mutation.scope, targetTeamId: targetTeam } })
  })
}
