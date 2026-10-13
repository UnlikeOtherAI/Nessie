import type { McpCatalogEntry, Prisma } from '@prisma/client'
import type { AppCurationFields, CatalogContentSnapshot, CatalogClassification } from '@nessie/schemas'
import { CATALOG_CONTENT_RUBRIC_VERSION, CATALOG_CONTENT_SCANNER_VERSION } from '@nessie/schemas'
import { catalogContentDigest, hashJsonValue } from '@nessie/runtime'
import { firstPartyProviderOf, firstPartyToolDescriptors } from '../first-party-providers.js'
import { toJsonRecord } from '../mcp-catalog-guards.js'

/** Credentials contribute their shape, never their values. */
const configurationShape = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(configurationShape)
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, configurationShape(item)]),
  )
  return value === null ? 'null' : typeof value
}

const publicEndpointIdentity = (value: unknown): unknown => {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return { origin: url.origin, path: url.pathname, queryNames: [...url.searchParams.keys()].sort() }
  } catch { return null }
}

export type AppSnapshotRow = Pick<McpCatalogEntry,
  'id' | 'organizationId' | 'name' | 'label' | 'description' | 'displayName' | 'shortDescription' | 'longDescription' | 'vendor'
  | 'primaryCategory' | 'categories' | 'tags' | 'aliases' | 'websiteUrl' | 'documentationUrl' | 'repositoryUrl'
  | 'purposeDescriptor' | 'protocol' | 'authMethod' | 'authConfig' | 'defaultTransportConfig' | 'registryVersion'
  | 'contentOrigin' | 'endorsedDigest' | 'activeContentReviewId' | 'contentCapabilitySnapshot'>

export const appConfigurationIdentity = (row: Pick<AppSnapshotRow,
  'protocol' | 'authMethod' | 'authConfig' | 'defaultTransportConfig' | 'registryVersion'>) => {
  const transport = toJsonRecord(row.defaultTransportConfig)
  return {
    protocol: row.protocol, authMethod: row.authMethod, registryVersion: row.registryVersion,
    endpoint: publicEndpointIdentity(transport.url), provider: transport.provider ?? null,
    // Stdio packages are not editable in this surface. Their identity still invalidates old evidence.
    command: transport.command ?? null, package: transport.package ?? null, version: transport.version ?? null,
    transportShape: configurationShape(transport), authShape: configurationShape(row.authConfig),
    configurationDigest: `nessie_${hashJsonValue({ transport: row.defaultTransportConfig, auth: row.authConfig })}`,
  }
}

export const appCurationFields = (row: AppSnapshotRow): AppCurationFields => ({
  displayName: row.displayName ?? row.label, shortDescription: row.shortDescription ?? row.description,
  longDescription: row.longDescription, description: row.description, vendor: row.vendor,
  primaryCategory: row.primaryCategory, categories: row.categories, tags: row.tags, aliases: row.aliases,
  websiteUrl: row.websiteUrl, documentationUrl: row.documentationUrl, repositoryUrl: row.repositoryUrl,
})

export const appContentSnapshot = (row: AppSnapshotRow, candidate?: AppCurationFields): CatalogContentSnapshot => {
  const fields = candidate ?? appCurationFields(row)
  const configuration = appConfigurationIdentity(row)
  const captured = toJsonRecord(row.contentCapabilitySnapshot)
  const provider = firstPartyProviderOf(row.defaultTransportConfig)
  const capabilities = provider ? {
    tools: firstPartyToolDescriptors(provider), resources: [], prompts: [], complete: true,
    configuration,
  } : captured
  const matching = catalogContentDigest({ format: 1, subjectKind: 'mcp_app', metadata: { configuration },
    documents: [], dependenciesComplete: true }) === catalogContentDigest({
    format: 1, subjectKind: 'mcp_app', metadata: { configuration: capabilities.configuration ?? null },
    documents: [], dependenciesComplete: true,
  })
  return {
    format: 1, subjectKind: 'mcp_app',
    metadata: { name: row.name, label: candidate ? fields.displayName : row.label, fields,
      purposeDescriptor: row.purposeDescriptor,
      configuration, capabilities }, documents: [],
    dependenciesComplete: matching && capabilities.complete === true,
  }
}

export type AppReviewEvidence = {
  id: string; digest: string; subjectId: string; subjectKind: string; state: string;
  scannerVersion: number; rubricVersion: number;
}

export const appReviewMatches = (row: AppSnapshotRow, review: AppReviewEvidence | null,
  snapshot = appContentSnapshot(row)): boolean => Boolean(
  snapshot.dependenciesComplete && review && review.subjectKind === 'mcp_app' && review.subjectId === row.id
  && review.digest === catalogContentDigest(snapshot) && review.scannerVersion === CATALOG_CONTENT_SCANNER_VERSION
  && review.rubricVersion === CATALOG_CONTENT_RUBRIC_VERSION,
)

/** Historical verified badges never become a claim that a content check ran. */
export const appClassification = (row: AppSnapshotRow, review: AppReviewEvidence | null): CatalogClassification => {
  const snapshot = appContentSnapshot(row)
  if (row.contentOrigin === 'nessie') return 'nessie_made'
  if (row.endorsedDigest === catalogContentDigest(snapshot)) return 'nessie_approved'
  if (review?.state === 'clean' && appReviewMatches(row, review, snapshot)) return 'checked'
  return 'public_unverified'
}

export const snapshotJson = (snapshot: CatalogContentSnapshot): Prisma.InputJsonValue =>
  snapshot as Prisma.InputJsonValue
