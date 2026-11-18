import { createHash } from 'node:crypto'
import { type AppDistribution, type AppNessieApproval } from '@nessie/schemas'
import {
  OwnedCatalogApprovalSchema,
  OwnedCatalogAuthorshipSchema,
  type OwnedCatalogEntry,
} from '@nessie/schemas/owned-catalog-wire'

/** Same recursive key ordering as the public publisher; array order is material. */
export const canonicalCatalogJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalCatalogJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalCatalogJson(record[key])}`).join(',')}}`
  }
  const serialized = JSON.stringify(value)
  if (serialized === undefined) throw new Error('Catalog material must be JSON')
  return serialized
}

export const catalogSha256 = (value: string): string =>
  createHash('sha256').update(value, 'utf8').digest('hex')

export const catalogMaterialDigest = (
  entry: Pick<OwnedCatalogEntry, 'identity' | 'remotes' | 'packages'>,
): string => catalogSha256(canonicalCatalogJson({
  identity: entry.identity,
  remotes: entry.remotes,
  packages: entry.packages,
}))

export const isNessieCatalogEvidenceUrl = (value: string): boolean => {
  const url = new URL(value)
  return url.protocol === 'https:' && url.hostname === 'github.com'
    && url.pathname.startsWith('/UnlikeOtherAI/nessie-mcp-catalog/')
    && !url.username && !url.password && !url.search
}

/** Stored true is only a candidate; expiry and material are checked on every read. */
export const effectiveNessieApproval = (input: {
  nessieApproved?: boolean
  ownedCatalogMaterialDigest?: string | null
  ownedCatalogEvidence?: unknown
  distribution?: AppDistribution
}, now = Date.now()): AppNessieApproval | null => {
  if (!input.nessieApproved || !input.ownedCatalogMaterialDigest) return null
  const evidence = input.ownedCatalogEvidence as {
    approval?: unknown; trusted?: unknown; remoteId?: string; authDeclared?: boolean
  } | null
  if (!evidence || evidence.trusted !== true) return null
  const parsed = OwnedCatalogApprovalSchema.safeParse(evidence.approval)
  if (!parsed.success) return null
  const approval = parsed.data
  if (input.distribution === 'remote' && (!evidence.remoteId || !evidence.authDeclared
    || !approval.testedRemoteIds.includes(evidence.remoteId))) return null
  const testedAt = Date.parse(approval.testedAt)
  const expiresAt = Date.parse(approval.expiresAt)
  if (approval.materialDigest !== input.ownedCatalogMaterialDigest
    || testedAt > now || expiresAt <= now || expiresAt <= testedAt
    || expiresAt - testedAt > (input.distribution === 'remote' ? 30 : 90) * 24 * 60 * 60 * 1000
    || !isNessieCatalogEvidenceUrl(approval.evidenceUrl)
    || !isNessieCatalogEvidenceUrl(approval.decisionUrl)) return null
  return {
    testedAt: approval.testedAt,
    expiresAt: approval.expiresAt,
    evidenceUrl: approval.evidenceUrl,
    limitations: approval.limitations,
  }
}

export const effectiveNessieAuthorship = (input: {
  madeByNessie?: boolean
  ownedCatalogId?: string | null
  ownedCatalogEvidence?: unknown
}): boolean => {
  if (!input.madeByNessie || !input.ownedCatalogId) return false
  const evidence = input.ownedCatalogEvidence as { authorship?: unknown; trusted?: unknown } | null
  if (!evidence || evidence.trusted !== true) return false
  const parsed = OwnedCatalogAuthorshipSchema.safeParse(evidence.authorship)
  return parsed.success && parsed.data.componentId === input.ownedCatalogId
    && isNessieCatalogEvidenceUrl(parsed.data.evidenceUrl)
    && isNessieCatalogEvidenceUrl(parsed.data.decisionUrl)
}
