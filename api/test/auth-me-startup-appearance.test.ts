import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { THEME_CATALOG_KEY, exampleCustomTheme } from '@nessie/schemas'

import { registerAuthRoutes } from '../src/routes/auth.js'
import { readStartupAppearance } from '../src/services/custom-themes.js'

const userId = '00000000-0000-4000-8000-00000000000a'
const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const orgThemeId = '00000000-0000-4000-8000-000000000011'
const otherThemeId = '00000000-0000-4000-8000-000000000012'

const makeTheme = (id: string, name: string, scope: 'organization' | 'team') => ({
  id,
  scope,
  manifest: { ...exampleCustomTheme(), name },
})

const makeMockDb = (options: {
  orgCatalog?: { themes: ReturnType<typeof makeTheme>[]; default: string | null }
  teamCatalog?: { themes: ReturnType<typeof makeTheme>[]; default: string | null }
  orgTheme?: unknown
}) => ({
  scopedSetting: {
    findFirst: async ({ where }: { where: { scope: string; key: string } }) => {
      if (where.key !== THEME_CATALOG_KEY) return null
      if (where.scope === 'organization' && options.orgCatalog) return { id: 'org-row', value: options.orgCatalog }
      if (where.scope === 'team' && options.teamCatalog) return { id: 'team-row', value: options.teamCatalog }
      return null
    },
    findMany: async () => [],
  },
  organization: {
    findUnique: async () => ({ theme: options.orgTheme ?? null }),
  },
  organizationMember: { findMany: async () => [] },
  projectMember: { findMany: async () => [] },
  teamMember: { findMany: async () => [] },
  teamSectionRule: { findMany: async () => [] },
})

test('readStartupAppearance resolves team default, org theme, and only the active custom theme', async () => {
  const active = makeTheme(orgThemeId, 'Brand', 'organization')
  const unused = makeTheme(otherThemeId, 'Unused', 'team')
  const db = makeMockDb({
    orgCatalog: { themes: [active], default: `custom:${orgThemeId}` },
    teamCatalog: { themes: [unused], default: null },
    orgTheme: { appearance: 'light', accent: '#123456', surface: '#ffffff', sidebar: null },
  }) as unknown as PrismaClient

  const inherited = await readStartupAppearance(db, organizationId, teamId, 'team-default')
  assert.equal(inherited?.effectiveDefault, `custom:${orgThemeId}`)
  assert.equal(inherited?.activeCustomTheme?.id, orgThemeId)
  assert.deepEqual(inherited?.organizationTheme, {
    appearance: 'light', accent: '#123456', surface: '#ffffff', sidebar: null,
  })

  const builtinChoice = await readStartupAppearance(db, organizationId, teamId, 'nessie')
  assert.equal(builtinChoice?.effectiveDefault, `custom:${orgThemeId}`)
  assert.equal(builtinChoice?.activeCustomTheme, null)

  const explicitOther = await readStartupAppearance(db, organizationId, teamId, `custom:${otherThemeId}`)
  assert.equal(explicitOther?.activeCustomTheme?.id, otherThemeId)
})

test('/api/auth/me includes live startupAppearance so clients skip serial startup theme fetches', async () => {
  const active = makeTheme(orgThemeId, 'Brand', 'organization')
  const claims = { sub: userId, org: organizationId, proj: projectId, team: teamId, roles: ['owner'],
    providerId: 'local', providerType: 'local-bootstrap', sid: 'session-1', iat: 1_700_000_000, exp: 1_700_086_400 }
  const user = { id: userId, email: 'owner@example.com', displayName: 'Owner', avatarUrl: null,
    avatarAttachmentId: null, pronouns: null, superAdmin: false, preferences: { theme: 'team-default' } }

  const app = Fastify({ logger: false })
  registerAuthRoutes(app, {
    prisma: makeMockDb({
      orgCatalog: { themes: [active], default: `custom:${orgThemeId}` },
      teamCatalog: { themes: [], default: null },
    }) as unknown as PrismaClient,
    config: { mode: 'hosted', auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false },
      teamData: { enabled: false } },
    getAuthorizationToken: () => 'token',
    authenticateRequest: async () => ({ authority: 'selected-team', user, claims,
      actorContext: { actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
        tenant: { organizationId, teamId }, actionContext: { requestId: 'startup-appearance' } } }),
  } as unknown as Parameters<typeof registerAuthRoutes>[1])

  try {
    const res = await app.inject({ url: '/api/auth/me' })
    assert.equal(res.statusCode, 200)
    const data = res.json().data
    assert.equal(data.startupAppearance?.effectiveDefault, `custom:${orgThemeId}`)
    assert.equal(data.startupAppearance?.activeCustomTheme?.id, orgThemeId)
    assert.equal(data.startupAppearance?.organizationTheme, null)
  } finally {
    await app.close()
  }
})
