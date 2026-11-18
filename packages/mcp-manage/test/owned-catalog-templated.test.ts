import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { mapOwnedCatalogFields, selectCatalogRemote } from '../src/owned-catalog/mapping.js'
import { catalogMaterialDigest } from '../src/owned-catalog/material.js'
import {
  OwnedCatalogEntrySchema,
  OwnedCatalogRemoteSchema,
  OwnedCatalogSchema,
} from '@nessie/schemas/owned-catalog-wire'
import { connectionFieldSetOfTransport, presentAppSummary } from '../src/index.js'
import { catalogFixture } from './owned-catalog-fixture.js'

/**
 * The owned catalogue's templated remote: a remote whose `url` is an address
 * template, with the connection fields a person fills it from. The fixture is
 * the ServiceNow entry the catalogue repository publishes, exactly as the
 * plan writes it out (docs/plans/2026-11-17-supported-apps/overview.md).
 */

const servicenow = (): Record<string, unknown> => JSON.parse(readFileSync(
  new URL('./fixtures/owned-catalog/servicenow-entry-v1.json', import.meta.url), 'utf8')) as Record<string, unknown>

type RawRemote = { url: string; connectionFields?: Record<string, unknown>[] } & Record<string, unknown>
const withRemote = (change: (remote: RawRemote) => RawRemote): unknown => {
  const entry = servicenow()
  const [remote] = entry.remotes as RawRemote[]
  return { ...entry, remotes: [change(structuredClone(remote!))] }
}
/** A plain remote: no fields, and so no sign-in addresses that would name them. */
const withoutFields = (remote: RawRemote): RawRemote => {
  const plain = { ...remote, auth: { ...(remote.auth as Record<string, unknown>) } }
  delete plain.connectionFields
  delete plain.auth.authorizationUrl
  delete plain.auth.tokenUrl
  return plain
}
const field = (key: string, kind: string, example: string, pattern = '^.+$') =>
  ({ key, kind, pattern, example, required: true })

test('a current-format catalogue still parses exactly as published', () => {
  const raw = JSON.parse(catalogFixture('catalog')) as unknown
  assert.deepEqual(OwnedCatalogSchema.parse(raw), raw)
  const entry = OwnedCatalogEntrySchema.parse((raw as { entries: unknown[] }).entries[0])
  assert.equal('connectionFields' in entry.remotes[0]!, false)
  assert.deepEqual(mapOwnedCatalogFields(entry, selectCatalogRemote(entry)!).defaultTransportConfig,
    { transport: 'http', url: 'https://mcp.example.com/weather' })
  // A plain remote's url is still a credential-free HTTPS URL.
  for (const url of ['http://mcp.example.com/x', 'https://user:pw@mcp.example.com/x', 'https://mcp.example.com/#x',
    'mcp.example.com']) {
    assert.equal(OwnedCatalogEntrySchema.safeParse(withRemote((remote) => ({ ...withoutFields(remote), url })))
      .success, false, url)
  }
})

test('the ServiceNow entry parses with its digest and projects to a usable remote row', () => {
  const entry = OwnedCatalogEntrySchema.parse(servicenow())
  assert.equal(catalogMaterialDigest(entry), entry.materialDigest)
  const remote = selectCatalogRemote(entry)
  assert.equal(remote?.id, 'instance-mcp-server')
  const mapped = mapOwnedCatalogFields(entry, remote!)
  assert.equal(mapped.protocol, 'http')
  assert.equal(mapped.authMethod, 'oauth2')
  // ServiceNow signs in on the instance itself, with the person's own client or the operator's.
  assert.deepEqual(mapped.authConfig, {
    method: 'oauth2', authorizationUrl: 'https://{instance}.service-now.com/oauth_auth.do',
    tokenUrl: 'https://{instance}.service-now.com/oauth_token.do', scopes: [], clientSource: 'operator_or_instance',
  })
  // The template is kept with its fields and never as a dialable url.
  assert.deepEqual(mapped.defaultTransportConfig, {
    transport: 'http',
    addressTemplate: 'https://{instance}.service-now.com/sncapps/mcp-server/mcp/{serverName}',
    connectionFields: remote!.connectionFields,
  })
  assert.equal('url' in mapped.defaultTransportConfig, false)
  const set = connectionFieldSetOfTransport(mapped.defaultTransportConfig)
  assert.deepEqual(set.fields.map((each) => each.key), ['instance', 'serverName'])
  assert.ok(set.remoteAddress)
  // Apps and the card are told to ask for the fields before connecting.
  const summary = presentAppSummary({
    id: '00000000-0000-4000-8000-000000000001', slug: 'servicenow', name: 'servicenow', label: 'ServiceNow',
    displayName: 'ServiceNow', description: mapped.description, shortDescription: mapped.shortDescription,
    authMethod: 'oauth2', defaultTransportConfig: mapped.defaultTransportConfig, appSource: 'nessie_catalog',
    featured: false, featuredOrder: null, primaryCategory: 'customer_support', categories: [], tags: [],
    vendor: 'ServiceNow', iconUrl: null, distribution: 'remote', trustLevel: 'community', status: 'published',
    aliases: [], integratedProducts: [], ownedCatalogId: null, nessieApproved: false, madeByNessie: false,
    toolCount: null, resourceCount: null, promptCount: null,
  } as never, { classification: undefined, connectionStatuses: [], locks: [], serverUnreachable: false } as never)
  assert.equal(summary.fieldsBeforeConnect, true)
  assert.deepEqual(summary.connectionFields?.map((each) => each.kind), ['subdomain', 'server_name'])
})

test('a template is refused when a field does not fill it, is unused, or could move the domain', () => {
  const refused: Array<[string, (remote: RawRemote) => RawRemote]> = [
    ['a placeholder no field fills', (remote) => ({ ...remote, url: `${remote.url}/{tenant}` })],
    ['a field the address does not use', (remote) => ({
      ...remote, connectionFields: [...remote.connectionFields!, field('region', 'subdomain', 'eu')],
    })],
    ['a host field inside a host', (remote) => ({
      ...remote, url: 'https://{instance}.service-now.com/mcp', connectionFields: [field('instance', 'host', 'acme.example')],
    })],
    ['a subdomain after the first label', (remote) => ({
      ...remote, url: 'https://api.{instance}.service-now.com/mcp/{serverName}',
    })],
    ['a subdomain before a bare top-level domain', (remote) => ({
      ...remote, url: 'https://{instance}.com/mcp/{serverName}',
    })],
    ['two fields in one label', (remote) => ({
      ...remote, url: 'https://{instance}{serverName}.service-now.com/mcp',
    })],
    ['a name inside the host', (remote) => ({
      ...remote, url: 'https://{serverName}.service-now.com/mcp/{instance}',
    })],
    ['part of a path segment', (remote) => ({
      ...remote, url: 'https://{instance}.service-now.com/mcp/server-{serverName}',
    })],
    ['a whole address with a path after it', (remote) => ({
      ...remote, url: '{address}/mcp', connectionFields: [field('address', 'mcp_url', 'https://mcp.example.com/x')],
    })],
    ['an optional field', (remote) => ({
      ...remote, connectionFields: [remote.connectionFields![0]!, { ...remote.connectionFields![1]!, required: false }],
    })],
    ['a field kind that is not part of an address', (remote) => ({
      ...remote, url: 'https://{instance}.service-now.com/mcp/{login}',
      connectionFields: [remote.connectionFields![0]!, field('login', 'username', 'alma')],
    })],
    ['no fields at all', (remote) => ({ ...remote, connectionFields: [] })],
    ['a plain http address', (remote) => ({ ...remote, url: remote.url.replace('https://', 'http://') })],
  ]
  for (const [name, change] of refused) {
    assert.equal(OwnedCatalogEntrySchema.safeParse(withRemote(change)).success, false, name)
  }
})

test('a templated url without fields is still skipped, as before', () => {
  const entry = OwnedCatalogEntrySchema.parse(withRemote((remote) => ({
    ...withoutFields(remote), url: 'https://acme.service-now.com/mcp/{server-name}',
  })))
  assert.equal(selectCatalogRemote(entry), null)
})

test('sign-in addresses come in pairs, on OAuth only, and use only the remote\'s own fields', () => {
  type Auth = Record<string, unknown>
  const withAuth = (change: (auth: Auth) => Auth) => withRemote((remote) => ({
    ...remote, auth: change({ ...(remote.auth as Auth) }),
  }))
  assert.equal(OwnedCatalogEntrySchema.safeParse(withAuth((auth) => auth)).success, true)
  const refused: Array<[string, (auth: Auth) => Auth]> = [
    ['an authorization address alone', (auth) => ({ ...auth, tokenUrl: undefined })],
    ['a token address alone', (auth) => ({ ...auth, authorizationUrl: undefined })],
    ['on a key remote', (auth) => ({ ...auth, method: 'api_key', headerName: 'x-key' })],
    ['a placeholder no field fills', (auth) => ({ ...auth, tokenUrl: 'https://{tenant}.service-now.com/oauth_token.do' })],
    ['a field inside another label', (auth) => ({ ...auth,
      authorizationUrl: 'https://login.{instance}.service-now.com/oauth_auth.do' })],
    ['plain http', (auth) => ({ ...auth, tokenUrl: 'http://{instance}.service-now.com/oauth_token.do' })],
  ]
  for (const [name, change] of refused) {
    assert.equal(OwnedCatalogEntrySchema.safeParse(withAuth(change)).success, false, name)
  }
  // A remote without fields names fixed addresses only.
  const plain = (auth: Auth) => withRemote((remote) => ({ ...withoutFields(remote), url: 'https://mcp.example.com/mcp',
    auth: { ...(remote.auth as Auth), ...auth } }))
  assert.equal(OwnedCatalogEntrySchema.safeParse(plain({ authorizationUrl: 'https://auth.example.com/authorize',
    tokenUrl: 'https://auth.example.com/token' })).success, true)
  assert.equal(OwnedCatalogEntrySchema.safeParse(plain({ authorizationUrl: 'https://{instance}.example.com/authorize',
    tokenUrl: 'https://auth.example.com/token' })).success, false)
})


test('a service account signs in at a token address alone, and a scope may name only the remote\'s fields', () => {
  type Auth = Record<string, unknown>
  const withAuth = (change: (auth: Auth) => Auth) => withRemote((remote) => ({
    ...remote, auth: change({ ...(remote.auth as Auth) }),
  }))
  const serviceAccount = (auth: Auth) => ({ ...auth, authorizationUrl: undefined, grant: 'client_credentials' })
  const parsed = OwnedCatalogEntrySchema.safeParse(withAuth(serviceAccount))
  assert.equal(parsed.success, true)
  const entry = parsed.success ? parsed.data : null
  assert.deepEqual(mapOwnedCatalogFields(entry!, selectCatalogRemote(entry!)!).authConfig, {
    method: 'oauth2', tokenUrl: 'https://{instance}.service-now.com/oauth_token.do',
    clientSource: 'operator_or_instance', grant: 'client_credentials', scopes: [],
  })
  const refused: Array<[string, (auth: Auth) => Auth]> = [
    ['a service account with a browser sign-in address', (auth) => ({ ...auth, grant: 'client_credentials' })],
    ['a service account without a token address', (auth) => ({ ...serviceAccount(auth), tokenUrl: undefined })],
    ['a grant on a key remote', (auth) => ({ ...auth, method: 'bearer', authorizationUrl: undefined,
      tokenUrl: undefined, grant: 'client_credentials' })],
    ['a scope host moved by a field', (auth) => ({ ...auth, scopes: ['https://evil.{instance}.example/.default'] })],
    ['a scope naming no declared field', (auth) => ({ ...auth, scopes: ['https://{tenant}.service-now.com/.default'] })],
  ]
  for (const [name, change] of refused) {
    assert.equal(OwnedCatalogEntrySchema.safeParse(withAuth(change)).success, false, name)
  }
  // A templated scope and the resource choice travel to the row.
  const scoped = OwnedCatalogEntrySchema.parse(withAuth((auth) => ({ ...auth, resourceIndicator: false,
    scopes: ['https://{instance}.service-now.com/useraccount', 'offline_access'] })))
  assert.deepEqual(mapOwnedCatalogFields(scoped, selectCatalogRemote(scoped)!).authConfig, {
    method: 'oauth2', authorizationUrl: 'https://{instance}.service-now.com/oauth_auth.do',
    tokenUrl: 'https://{instance}.service-now.com/oauth_token.do', clientSource: 'operator_or_instance',
    resourceIndicator: false, scopes: ['https://{instance}.service-now.com/useraccount', 'offline_access'],
  })
})

test('the remotes the sign-in plan publishes for Dataverse, Atlas, Datadog and Apollo parse and map', () => {
  const plan = readFileSync(new URL('../../../docs/plans/2026-11-17-supported-apps/sign-in-clients.md', import.meta.url),
    'utf8')
  const remotes = [...plan.matchAll(/```json\n([\s\S]*?)\n```/g)]
    .map((match, index) => OwnedCatalogRemoteSchema.parse({ id: `remote-${index}`, version: null,
      ...(JSON.parse(match[1]!) as object) }))
  assert.deepEqual(remotes.map((remote) => remote.auth.method), ['oauth2', 'oauth2', 'bearer', 'api_key'])
  const entry = (remote: (typeof remotes)[number]) =>
    OwnedCatalogEntrySchema.parse({ ...servicenow(), remotes: [remote] })
  const [dataverse, atlas, datadog, apollo] = remotes.map((remote) => {
    const parsed = entry(remote)
    return mapOwnedCatalogFields(parsed, selectCatalogRemote(parsed)!)
  })
  assert.deepEqual((dataverse!.authConfig as { scopes: string[] }).scopes,
    ['https://{environmentHost}/.default', 'offline_access'])
  assert.equal((dataverse!.authConfig as { resourceIndicator?: boolean }).resourceIndicator, false)
  assert.equal((atlas!.authConfig as { grant?: string }).grant, 'client_credentials')
  assert.equal(datadog!.authMethod, 'bearer')
  assert.deepEqual(apollo!.authConfig, { method: 'api_key', headerName: 'X-Api-Key', valuePrefix: '' })
})
