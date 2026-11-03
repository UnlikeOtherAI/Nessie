import type { PublishedSkillSummary } from '@nessie/schemas'
import { hashJsonValue } from '@nessie/runtime'

export type PlatformSkillCatalogueEntry = Pick<PublishedSkillSummary,
  'id' | 'slug' | 'name' | 'description' | 'category' | 'releaseId'>

export type PlatformSkillCatalogueDiscovery = {
  mode: 'literal_substring' | 'browse'; query: string | null; returned: number; scanned: number;
  exhausted: boolean; budgetTruncated: boolean;
  recovery: { query: null; cursor: null; categoryId?: string; category?: string } | null;
}

export type PlatformSkillCatalogueMeta = {
  hasMore: boolean; prevCursor: null; nextCursor: string | null; discovery: PlatformSkillCatalogueDiscovery;
}

export type PlatformSkillCataloguePage = { data: PublishedSkillSummary[]; meta: PlatformSkillCatalogueMeta }
export type FormattedPlatformSkillCatalogue = {
  data: PlatformSkillCatalogueEntry[]; meta: PlatformSkillCatalogueMeta;
}

/** One exact release's discovery metadata. Provenance, classifications and bodies stay out of model input. */
export const platformSkillCatalogueEntry = (row: PlatformSkillCatalogueEntry): PlatformSkillCatalogueEntry => ({
  id: row.id, slug: row.slug, name: row.name, description: row.description,
  category: row.category, releaseId: row.releaseId,
})

export const platformSkillCatalogueMetadataHash = (row: PlatformSkillCatalogueEntry): string =>
  hashJsonValue(platformSkillCatalogueEntry(row))

export const platformSkillCatalogueDiscovery = (input: {
  query?: string; categoryId?: string; category?: string; returned: number; scanned: number; hasMore: boolean;
}): PlatformSkillCatalogueDiscovery => ({
  mode: input.query ? 'literal_substring' : 'browse', query: input.query || null,
  returned: input.returned, scanned: input.scanned, exhausted: !input.hasMore, budgetTruncated: false,
  recovery: input.query && input.returned === 0 ? { query: null, cursor: null,
    ...(input.categoryId ? { categoryId: input.categoryId }
      : input.category ? { category: input.category } : {}) } : null,
})

/** Bound the complete JSON and resume after the last emitted entry, including when no index entry fits. */
export const formatPlatformSkillCatalogue = (
  page: { data: readonly PlatformSkillCatalogueEntry[]; meta: PlatformSkillCatalogueMeta },
  options: { maxCharacters?: number; cursor?: string | null } = {},
): FormattedPlatformSkillCatalogue => {
  const maxCharacters = options.maxCharacters ?? 28_000
  if (!Number.isInteger(maxCharacters) || maxCharacters < 1) throw new RangeError('Invalid skill catalogue budget')
  const output: FormattedPlatformSkillCatalogue = { data: page.data.map(platformSkillCatalogueEntry),
    meta: { ...page.meta, discovery: { ...page.meta.discovery } } }
  while (JSON.stringify(output).length > maxCharacters && output.data.length > 0) {
    output.data.pop()
    output.meta.hasMore = true
    output.meta.nextCursor = output.data.at(-1)?.id ?? options.cursor ?? null
    output.meta.discovery.returned = output.data.length
    output.meta.discovery.exhausted = false
    output.meta.discovery.budgetTruncated = true
  }
  if (JSON.stringify(output).length > maxCharacters) throw new RangeError('Skill catalogue metadata exceeds its budget')
  return output
}
