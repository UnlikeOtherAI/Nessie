import { generateKeyPairSync } from 'node:crypto'
import Fastify from 'fastify'
import { registerTeamProvisioningRoutes } from '../../src/routes/team-provisioning.js'
import { withTeamInterfaces } from './team-interface-fakes.js'

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
export const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }
Object.assign(process.env, { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
  UOA_CONFIG_URL: settings.configUrl, UOA_CLIENT_SECRET: settings.clientSecret, UOA_CONFIG_JWT_KID: settings.kid,
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
  UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback' })

type HostOptions = {
  addressUnavailable?: boolean; teams?: string[]; unavailable?: boolean; denied?: boolean; uoa?: boolean
}
export const buildHostApp = (options: HostOptions = {}) => {
  const calls: string[] = []
  const teams = options.teams ?? ['design']
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const fetchImpl = async (url: URL) => {
    calls.push(url.pathname)
    if (options.addressUnavailable && url.pathname.endsWith('/address')) return json(503, {})
    if (url.pathname === '/org/me') {
      if (options.unavailable) return json(503, {})
      if (options.denied) return json(403, {})
      return json(200, { org: { org_id: 'org-acme', org_role: 'member', teams: teams.map(t => `team-${t}`),
        team_roles: Object.fromEntries(teams.map(t => [`team-${t}`, 'member'])),
        team_directory: teams.map(t => ({ orgId: 'org-acme', teamId: `team-${t}`, name: t, orgName: 'Acme' })) } })
    }
    if (url.pathname === '/domain/organisations/resolve' && url.searchParams.get('org') === 'acme') {
      return json(200, { ok: true, org_id: 'org-acme', org_name: 'Acme', org_slug: 'acme' })
    }
    const slug = url.searchParams.get('team')
    if (url.pathname === '/domain/teams/resolve' && url.searchParams.get('org') === 'acme'
      && (slug === 'design' || slug === 'research')) {
      return json(200, { ok: true, team_id: `team-${slug}`, org_id: 'org-acme' })
    }
    const address = /^\/domain\/teams\/team-(design|research|assets)\/address$/.exec(url.pathname)
    if (address) return json(200, { ok: true, team_slug: address[1], org_slug: 'acme', team_name: 'T', org_name: 'Acme' })
    return json(404, { error: 'NOT_FOUND' })
  }
  const app = Fastify()
  const deps = { fetchImpl, resolveHost: async () => ['93.184.216.34'] }
  registerTeamProvisioningRoutes(app, {
    prisma: withTeamInterfaces({ team: { findMany: async () => { throw new Error('Local roster must never be read') } } }),
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: 'local-person' },
      tenant: { organizationId: 'local-org' }, actionContext: options.uoa === false ? {} : {
        uoaIdentity: { subject: 'person', organizationId: 'org-acme', teamId: 'team-design', tokenVersion: 1 } } }),
    requireUserActor: () => true, teamHostBaseDomain: 'nessie.test',
  } as never, deps, { ...deps, settings })
  return { app, calls }
}

export const askHost = (app: ReturnType<typeof buildHostApp>['app'], host: string, team?: string) =>
  app.inject({ method: 'GET', url: `/api/hosts/team?host=${encodeURIComponent(host)}${team ? `&team=${team}` : ''}` })

export const directoryDepsFor = (organizationId: string,
  entries: Array<{ organizationId: string; teamId: string; label: string; orgName?: string }>) => ({
  settings, resolveHost: async () => ['93.184.216.34'], fetchImpl: async (_url: URL, init?: RequestInit) => new Response(JSON.stringify({
    self_identity: { subject: JSON.parse(Buffer.from(new Headers(init?.headers).get(
      'x-uoa-subject-assertion')!.split('.')[1]!, 'base64url').toString()).sub,
      display_name: 'Current person', email: null, avatar_image_url: null },
    org: { org_id: organizationId, org_role: 'owner', teams: entries.map(row => row.teamId),
      team_roles: Object.fromEntries(entries.map(row => [row.teamId, 'member'])),
      team_directory: entries.map(row => ({ ...row, orgId: row.organizationId, teamId: row.teamId,
        name: row.label, orgName: row.orgName })) },
  }), { status: 200 }),
})
