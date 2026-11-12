import { Prisma } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import type { KnowledgePageRecord, KnowledgePageVersionDisclosureInput } from './types.js'

/** Separate from editable metadata: a rename or a versionless folder edit cannot clear source custody. */
export const metadataDisclosureOf = (value: unknown): Required<KnowledgePageVersionDisclosureInput> => {
  if (value === null || value === undefined) return { basisScopes: [], disclosureSources: [] }
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid page metadata disclosure')
  const data = value as Record<string, unknown>
  const scopes = data['basisScopes']
  const sources = data['disclosureSources']
  if (!Array.isArray(scopes) || !Array.isArray(sources)
    || !scopes.every(scope => scope && typeof scope.scopeId === 'string' && typeof scope.scopeType === 'string')
    || !sources.every(source => source && typeof source.sourceChannelId === 'string'
      && (source.sourceAuthorUserId === null || typeof source.sourceAuthorUserId === 'string'))) {
    throw new Error('Invalid page metadata disclosure')
  }
  return { basisScopes: scopes, disclosureSources: sources }
}

export const canReadPageMetadata = (
  page: Pick<KnowledgePageRecord, 'metadataDisclosure'>, viewer: DisclosureViewer | null,
): boolean => viewer === null || canReadKnowledgePageVersion(metadataDisclosureOf(page.metadataDisclosure), viewer)

/** Query companion for name search and versionless folder listings; caller binds p. */
export const readablePageMetadataSql = (viewer?: DisclosureViewer): Prisma.Sql => {
  if (!viewer) return Prisma.sql`TRUE`
  if (viewer.kind === 'denied') return Prisma.sql`FALSE`
  const scopes = viewer.kind === 'autonomous' ? [] : viewer.scopes
  const reachable = scopes.map(scope => Prisma.sql`
    (b->>'scopeType' = ${scope.scopeType} AND b->>'scopeId' = ${scope.scopeId})`)
  const channels = scopes.filter(scope => scope.scopeType === 'channel').map(scope => scope.scopeId)
  return Prisma.sql`(p.metadata_disclosure IS NULL OR (
    jsonb_typeof(p.metadata_disclosure->'basisScopes') = 'array'
    AND jsonb_typeof(p.metadata_disclosure->'disclosureSources') = 'array'
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.metadata_disclosure->'basisScopes') b
      ${reachable.length ? Prisma.sql`WHERE NOT (${Prisma.join(reachable, ' OR ')})` : Prisma.empty})
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.metadata_disclosure->'disclosureSources') d
      ${channels.length ? Prisma.sql`WHERE d->>'sourceChannelId' NOT IN (${Prisma.join(channels)})` : Prisma.empty})
  ))`
}
