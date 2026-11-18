/**
 * Public catalog wire v1, mirrored from nessie-mcp-catalog/src/wire.ts. Read by
 * the owned-catalogue sync (`@nessie/mcp-manage`) and reused by Nessie's own
 * connector manifest entries (`@nessie/nessie-apps`), so both describe a
 * remote MCP server with one shape.
 */
import { addressTemplateIssue, ConnectionFieldsSchema } from './connection-fields.js'
import { remoteAddressTemplateIssue } from './remote-address.js'
import { z } from 'zod'

export const NESSIE_CATALOG_PUBLISHER = 'UnlikeOtherAI/nessie-mcp-catalog'
export const NESSIE_CATALOG_REPOSITORY_ID = 1417714962
const text = z.string().max(4000)
const key = z.string().min(1).max(300)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const timestamp = z.string().datetime()
const isPublicUrl = (value: string): boolean => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash
  } catch { return false }
}
const publicUrl = z.string().url().max(2000).refine(isPublicUrl, 'Must be a credential-free HTTPS URL without a fragment')

export const OwnedCatalogIdentitySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('registry'), name: key }).strict(),
  z.object({ kind: z.literal('package'), registryType: key, identifier: key, component: key }).strict(),
  z.object({ kind: z.literal('repository'), repositoryId: z.number().int().positive(), component: key }).strict(),
  z.object({ kind: z.literal('remote'), providerId: key, component: key }).strict(),
])

/**
 * A remote's `url` is a public HTTPS address. With `connectionFields` it is
 * instead an address template those fields fill, checked by the shared
 * connection-field contract (`remoteAddressTemplateIssue`): every
 * placeholder names a declared field, every field is used, and each stands
 * only where its kind keeps the host on the template's own terms. A remote
 * without the field parses exactly as before.
 *
 * An OAuth remote may also name its sign-in addresses (`authorizationUrl`,
 * `tokenUrl`, both or neither) for a vendor that publishes no discovery
 * metadata. They are templates of the same fields when the vendor's sign-in
 * is per instance (ServiceNow's `/oauth_auth.do` on the instance host), and
 * the connection then signs in with the person's own registered client or the
 * operator's for that issuer.
 */
export const OwnedCatalogRemoteSchema = z.object({
  id: key,
  transport: z.enum(['http', 'sse']),
  url: z.string().min(1).max(2000),
  connectionFields: ConnectionFieldsSchema.optional(),
  auth: z.object({
    method: z.enum(['none', 'bearer', 'api_key', 'oauth2', 'unknown']),
    headerName: z.string().max(100).nullable(),
    valuePrefix: z.enum(['Bearer ', 'Token ']).nullable(),
    hint: z.string().max(500).nullable(),
    scopes: z.array(key).max(50),
    authorizationUrl: z.string().min(1).max(2000).optional(),
    tokenUrl: z.string().min(1).max(2000).optional(),
    /** `client_credentials`: a service account signs in at `tokenUrl`, with no browser sign-in. */
    grant: z.enum(['authorization_code', 'client_credentials']).optional(),
    /** `false` for an authorization server that refuses RFC 8707 `resource` (Microsoft Entra v2). */
    resourceIndicator: z.boolean().optional(),
  }).strict(),
  version: z.string().max(200).nullable(),
}).strict().superRefine((remote, ctx) => {
  const addressIssue = (address: string): string | null => remote.connectionFields === undefined
    ? (z.string().url().safeParse(address).success && isPublicUrl(address) && !/[{}]/.test(address)
      ? null : 'Must be a credential-free HTTPS URL without a fragment')
    : addressTemplateIssue(address, remote.connectionFields)
  const issue = remote.connectionFields === undefined
    ? (z.string().url().safeParse(remote.url).success && isPublicUrl(remote.url)
      ? null : 'Must be a credential-free HTTPS URL without a fragment')
    : remoteAddressTemplateIssue(remote.url, remote.connectionFields)
  if (issue) ctx.addIssue({ code: 'custom', path: ['url'], message: issue })
  const { authorizationUrl, tokenUrl, method, grant, resourceIndicator, scopes } = remote.auth
  if (method !== 'oauth2' && (grant !== undefined || resourceIndicator !== undefined)) {
    ctx.addIssue({ code: 'custom', path: ['auth'], message: 'A grant and a resource choice belong to OAuth' })
  }
  // A scope naming a field is an address of the remote's own fields (an Entra resource); others are as written.
  if (remote.connectionFields) {
    scopes.forEach((scope, index) => {
      const problem = /[{}]/.test(scope) ? addressTemplateIssue(scope, remote.connectionFields!) : null
      if (problem) ctx.addIssue({ code: 'custom', path: ['auth', 'scopes', index], message: problem })
    })
  }
  if (grant === 'client_credentials') {
    if (tokenUrl === undefined || authorizationUrl !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['auth'], message: 'A service account signs in at a token address only' })
    }
  } else if (authorizationUrl === undefined && tokenUrl === undefined) {
    return
  } else if (method !== 'oauth2' || authorizationUrl === undefined || tokenUrl === undefined) {
    ctx.addIssue({ code: 'custom', path: ['auth'], message: 'Sign-in addresses come in pairs on an OAuth remote' })
    return
  }
  for (const [key, address] of [['authorizationUrl', authorizationUrl], ['tokenUrl', tokenUrl]] as const) {
    const problem = address === undefined ? null : addressIssue(address)
    if (problem) ctx.addIssue({ code: 'custom', path: ['auth', key], message: problem })
  }
})

export const OwnedCatalogApprovalSchema = z.object({
  policyVersion: z.literal('approval-policy-v1'),
  materialDigest: digest,
  testedRemoteIds: z.array(key).max(30),
  testedAt: timestamp,
  expiresAt: timestamp,
  nessieRevision: key,
  suiteRevision: key,
  environment: z.enum(['isolated-fixture', 'scoped-live-readonly']),
  checks: z.object({
    compatibility: z.literal('passed'),
    readOnlyFunctional: z.literal('passed'),
    authScope: z.literal('passed'),
    securityReview: z.literal('passed'),
  }).strict(),
  evidenceUrl: publicUrl,
  decisionUrl: publicUrl,
  limitations: z.array(text).max(20),
}).strict()

export const OwnedCatalogAuthorshipSchema = z.object({
  componentId: key,
  repositoryUrl: publicUrl,
  revision: key,
  evidenceUrl: publicUrl,
  decisionUrl: publicUrl,
}).strict()

export const OwnedCatalogEntrySchema = z.object({
  id: key,
  identity: OwnedCatalogIdentitySchema,
  sourceRefs: z.array(z.object({
    sourceId: key,
    nativeId: z.string().min(1).max(1000),
    revision: key,
    path: z.string().max(1000).nullable(),
    url: publicUrl,
    digest,
    license: key,
  }).strict()).min(1).max(30),
  metadata: z.object({
    name: key,
    displayName: key,
    description: text,
    vendor: z.string().max(300).nullable(),
    websiteUrl: publicUrl.nullable(),
    repositoryUrl: publicUrl.nullable(),
    documentationUrl: publicUrl.nullable(),
    categories: z.array(key).max(20),
    tags: z.array(key).max(50),
  }).strict(),
  remotes: z.array(OwnedCatalogRemoteSchema).max(30),
  packages: z.array(z.object({
    registryType: key,
    identifier: key,
    version: z.string().max(200).nullable(),
    transport: z.enum(['stdio', 'http', 'sse', 'unknown']),
  }).strict()).max(30),
  lifecycle: z.enum(['active', 'deprecated', 'withdrawn']),
  materialDigest: digest,
  nessieApproved: z.boolean(),
  madeByNessie: z.boolean(),
  approval: OwnedCatalogApprovalSchema.nullable(),
  authorship: OwnedCatalogAuthorshipSchema.nullable(),
}).strict()

export const OwnedCatalogManifestSchema = z.object({
  schemaVersion: z.literal(1),
  publisher: z.literal(NESSIE_CATALOG_PUBLISHER),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  generatedAt: timestamp,
  complete: z.literal(true),
  catalogPath: z.literal('dist/catalog.json'),
  catalogSha256: digest,
  entryCount: z.number().int().min(1).max(100_000),
  sourceSnapshots: z.array(z.object({
    id: key,
    kind: z.enum(['registry', 'markdown', 'tensorblock']),
    url: publicUrl,
    revision: key,
    sha256: digest,
    fetchedAt: timestamp,
    license: key,
    adapterVersion: z.literal(1),
    observations: z.number().int().nonnegative(),
    status: z.literal('complete'),
    snapshotPath: z.string().regex(/^inputs\/[a-z0-9-]+\/snapshot\.(json|md)$/),
  }).strict()).min(1).max(20),
}).strict()

export const OwnedCatalogSchema = z.object({
  schemaVersion: z.literal(1),
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  entries: z.array(OwnedCatalogEntrySchema).min(1).max(100_000),
}).strict()

export type OwnedCatalogEntry = z.infer<typeof OwnedCatalogEntrySchema>
export type OwnedCatalogManifest = z.infer<typeof OwnedCatalogManifestSchema>
export type OwnedCatalogRemote = z.infer<typeof OwnedCatalogRemoteSchema>
export type OwnedCatalogApproval = z.infer<typeof OwnedCatalogApprovalSchema>
