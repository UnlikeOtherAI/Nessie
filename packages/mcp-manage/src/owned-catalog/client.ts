import { safeFetch, type PinnedFetch } from '@nessie/runtime'
import {
  NESSIE_CATALOG_PUBLISHER,
  NESSIE_CATALOG_REPOSITORY_ID,
  OwnedCatalogManifestSchema,
  OwnedCatalogSchema,
  type OwnedCatalogEntry,
  type OwnedCatalogManifest,
} from '@nessie/schemas/owned-catalog-wire'
import { z } from 'zod'

import { catalogMaterialDigest, catalogSha256 } from './material.js'

export const NESSIE_CATALOG_URL =
  'https://raw.githubusercontent.com/UnlikeOtherAI/nessie-mcp-catalog/main/dist/manifest.json'
export const OWNED_CATALOG_MAX_BYTES = 80 * 1024 * 1024
const MANIFEST_MAX_BYTES = 256 * 1024
const REQUEST_TIMEOUT_MS = 20_000

export type OwnedCatalogFetchOptions = {
  manifestUrl?: string
  fetchImpl?: PinnedFetch
  signal?: AbortSignal
}

export type OwnedCatalogSnapshot = {
  revision: string
  trusted: boolean
  manifest: OwnedCatalogManifest
  entries: OwnedCatalogEntry[]
}

const pinnedFetch: PinnedFetch = async (url, init) => safeFetch(url, {
  headers: { accept: 'application/json', 'user-agent': 'Nessie-MCP-Catalog/1' },
  signal: init.signal,
})

/** Only a public GitHub artifact, resolved at one immutable repository revision. */
export const parseCatalogLocation = (value: string) => {
  const url = new URL(value)
  const parts = url.pathname.split('/').filter(Boolean)
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com'
    || url.port || url.username || url.password || url.search || url.hash
    || parts.length !== 5 || parts[3] !== 'dist' || parts[4] !== 'manifest.json'
    || parts.slice(0, 3).some((part) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))) {
    throw new Error('Catalog URL must name a public GitHub dist/manifest.json')
  }
  return { owner: parts[0]!, repository: parts[1]!, ref: parts[2]! }
}

const boundedText = async (response: Response, maximum: number): Promise<string> => {
  if (!response.ok) throw new Error(`Catalog request returned HTTP ${response.status}`)
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maximum) throw new Error('Catalog response exceeds its byte limit')
  if (!response.body) throw new Error('Catalog response has no body')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maximum) {
      await reader.cancel()
      throw new Error('Catalog response exceeds its byte limit')
    }
    text += decoder.decode(value, { stream: true })
  }
  return text + decoder.decode()
}

const requestText = async (
  url: string,
  maximum: number,
  options: OwnedCatalogFetchOptions,
): Promise<string> => {
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
    : AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const response = await (options.fetchImpl ?? pinnedFetch)(new URL(url), {
    headers: { accept: 'application/json', 'user-agent': 'Nessie-MCP-Catalog/1' },
    signal,
  })
  return boundedText(response, maximum)
}

const RepositorySchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string(),
  private: z.literal(false),
}).passthrough()
const CommitSchema = z.array(z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }).passthrough()).length(1)

/** Validate the complete artifact before any operational row can change. */
export const validateOwnedCatalog = (
  manifestValue: unknown,
  catalogText: string,
): Pick<OwnedCatalogSnapshot, 'manifest' | 'entries'> => {
  const manifestResult = OwnedCatalogManifestSchema.safeParse(manifestValue)
  if (!manifestResult.success) throw new Error('Catalog manifest failed schema validation')
  const manifest = manifestResult.data
  if (catalogSha256(catalogText) !== manifest.catalogSha256) throw new Error('Catalog artifact digest mismatch')
  const catalogResult = OwnedCatalogSchema.safeParse(JSON.parse(catalogText) as unknown)
  if (!catalogResult.success) throw new Error('Catalog artifact failed schema validation')
  const catalog = catalogResult.data
  if (catalog.sequence !== manifest.sequence || catalog.entries.length !== manifest.entryCount) {
    throw new Error('Catalog publication sequence or entry count mismatch')
  }
  const sourceIds = new Set(manifest.sourceSnapshots.map((source) => source.id))
  if (sourceIds.size !== manifest.sourceSnapshots.length) throw new Error('Duplicate catalog source identity')
  const ids = new Set<string>()
  for (const entry of catalog.entries) {
    if (ids.has(entry.id)) throw new Error('Duplicate catalog component identity')
    ids.add(entry.id)
    if (catalogMaterialDigest(entry) !== entry.materialDigest) throw new Error('Catalog material digest mismatch')
    for (const reference of entry.sourceRefs) {
      if (!sourceIds.has(reference.sourceId) && reference.sourceId !== 'nessie-curation') {
        throw new Error('Catalog refers to an undeclared source')
      }
    }
  }
  return { manifest, entries: catalog.entries }
}

export const fetchOwnedCatalog = async (
  options: OwnedCatalogFetchOptions = {},
): Promise<OwnedCatalogSnapshot> => {
  const location = parseCatalogLocation(
    options.manifestUrl ?? process.env.NESSIE_MCP_CATALOG_URL ?? NESSIE_CATALOG_URL,
  )
  const repositoryPath = `${location.owner}/${location.repository}`
  const repository = RepositorySchema.parse(JSON.parse(await requestText(
    `https://api.github.com/repos/${repositoryPath}`, MANIFEST_MAX_BYTES, options,
  )) as unknown)
  // A renamed/transferred or replaced public repository cannot inherit Nessie's endorsement.
  const trusted = repository.id === NESSIE_CATALOG_REPOSITORY_ID
    && repository.full_name === NESSIE_CATALOG_PUBLISHER
    && repositoryPath === NESSIE_CATALOG_PUBLISHER
  const commit = CommitSchema.parse(JSON.parse(await requestText(
    `https://api.github.com/repos/${repositoryPath}/commits?sha=${location.ref}&per_page=1`,
    MANIFEST_MAX_BYTES, options,
  )) as unknown)
  const revision = commit[0]!.sha
  const base = `https://raw.githubusercontent.com/${repositoryPath}/${revision}`
  const manifestText = await requestText(`${base}/dist/manifest.json`, MANIFEST_MAX_BYTES, options)
  const catalogText = await requestText(`${base}/dist/catalog.json`, OWNED_CATALOG_MAX_BYTES, options)
  return {
    ...validateOwnedCatalog(JSON.parse(manifestText) as unknown, catalogText),
    revision,
    trusted,
  }
}
