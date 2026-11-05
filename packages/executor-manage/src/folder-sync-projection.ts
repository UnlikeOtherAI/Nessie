import type { ExecutorFolderSync, Prisma, PrismaClient } from '@prisma/client'
import {
  canReadSpace,
  canWriteSpace,
  digestStream,
  documentRendition,
  fileRenditionMetadata,
  isSpaceInViewerTeam,
  mapPage,
  mapSpace,
  mapVersion,
  pageInclude,
  readableKnowledgePageFromVersions,
  readableKnowledgeSpaceWhere,
  spaceInclude,
  versionInclude,
  type KnowledgePageRecord,
  type KnowledgePageVersionRecord,
  type KnowledgeSpaceRecord,
  type NativeKnowledgeProvider,
  type SpaceViewer,
  type SyncRendition,
} from '@nessie/knowledge'
import { resolveScopedSetting, type FileService } from '@nessie/runtime'
import type {
  FolderSyncFidelity,
  FolderSyncReadOnlyReason,
  SyncExcludedSpace,
  SyncPage,
  SyncPageHead,
  SyncSpace,
} from '@nessie/schemas'

/**
 * What the computer's owner sees of their Documents, as sync describes it
 * (docs/standards/folder-sync.md → "What is mirrored", "Kind mapping").
 *
 * Every decision is the one the owner's own Finder makes with the same
 * viewer: the spaces are `readableKnowledgeSpaceWhere` inside the sync's team,
 * a page is readable through `readableKnowledgePageFromVersions` (every
 * version's disclosure basis, else the released published body as a read-only
 * mirror), and a page the Finder would hide is absent here too — never listed
 * by title. On top of that the mirror leaves out agent homes and agent-private
 * spaces and pages, the `restricted` tier always, `sensitive` unless the sync
 * includes it, and archived pages.
 *
 * Content hashes are of the exact bytes the download route serves: the
 * Markdown rendition of a document, the canonical xlsx of a spreadsheet
 * version, a file's stored bytes (kept as `Attachment.storedSha256`).
 */

export const FOLDER_SYNC_INCLUDE_SENSITIVE_SETTING = 'folderSync.includeSensitive'

/** Renders a spreadsheet version as its canonical `.xlsx` (`spreadsheetRendition`). */
export type FolderSyncSpreadsheetRenderer = (input: {
  organizationId: string; pageId: string; versionId: string; modifiedAt: Date
}) => Promise<SyncRendition>

export type FolderSyncProjectionDeps = {
  fileService: Pick<FileService, 'openStream'>
  provider?: Pick<NativeKnowledgeProvider, 'releasedPublishedPage'>
  renderSpreadsheet?: FolderSyncSpreadsheetRenderer
}

export type MirroredSpaces = {
  spaces: Map<string, KnowledgeSpaceRecord & { writable: boolean }>
  syncSpaces: SyncSpace[]
  excluded: SyncExcludedSpace[]
  includeSensitive: boolean
}

type Client = PrismaClient | Prisma.TransactionClient

/** `includeSensitive` as the owner asked, unless their organisation or team locks it off. */
export const effectiveIncludeSensitive = async (
  client: Client,
  sync: Pick<ExecutorFolderSync, 'organizationId' | 'teamId' | 'includeSensitive'>,
): Promise<boolean> => {
  const resolved = await resolveScopedSetting<boolean>(client, {
    organizationId: sync.organizationId, teamId: sync.teamId,
  }, FOLDER_SYNC_INCLUDE_SENSITIVE_SETTING)
  if (resolved.lockedAtScope !== null && resolved.value === false) return false
  return sync.includeSensitive
}

const isPersonal = (space: KnowledgeSpaceRecord, ownerUserId: string): boolean =>
  space.userId === ownerUserId && space.metadata?.personal === true

/** The spaces the mirror holds, and the readable ones it deliberately leaves out. */
export const listMirroredSpaces = async (
  client: Client,
  input: { organizationId: string; ownerUserId: string; viewer: SpaceViewer; includeSensitive: boolean },
): Promise<MirroredSpaces> => {
  const readable = readableKnowledgeSpaceWhere(input.organizationId, input.viewer)
  const rows = await client.knowledgeSpace.findMany({
    where: { organizationId: input.organizationId, deletedAt: null, ...(readable ? { AND: [readable] } : {}) },
    include: spaceInclude,
    orderBy: { id: 'asc' },
  })
  const spaces: MirroredSpaces['spaces'] = new Map()
  const syncSpaces: SyncSpace[] = []
  const excluded: SyncExcludedSpace[] = []
  for (const row of rows) {
    const space = mapSpace(row)
    // The team before every grant, and the read decision the Finder makes.
    if (!isSpaceInViewerTeam(space, input.viewer) || !canReadSpace(space, input.viewer)) continue
    if (space.ownerAgentId !== null || space.privateToAgentId !== null) {
      excluded.push({ spaceId: space.id, reason: 'agent_private_space' })
    } else if (space.sensitivityTier === 'restricted') {
      excluded.push({ spaceId: space.id, reason: 'restricted_space' })
    } else if (space.sensitivityTier === 'sensitive' && !input.includeSensitive) {
      excluded.push({ spaceId: space.id, reason: 'sensitive_excluded' })
    } else {
      const writable = canWriteSpace(space, input.viewer)
      spaces.set(space.id, { ...space, writable })
      syncSpaces.push({
        id: space.id,
        name: space.name.slice(0, 1000) || 'Untitled',
        personal: isPersonal(space, input.ownerUserId),
        sensitivity: space.sensitivityTier === 'sensitive' ? 'sensitive' : 'normal',
        writable,
      })
    }
  }
  return { spaces, syncSpaces, excluded, includeSensitive: input.includeSensitive }
}

/** The pages of mirrored spaces the mirror may hold at all, before the version decision. */
export const mirroredPageWhere = (
  spaceIds: readonly string[],
  includeSensitive: boolean,
): Prisma.KnowledgePageWhereInput => ({
  spaceId: { in: [...spaceIds] },
  deletedAt: null,
  status: { not: 'archived' },
  kind: { not: 'package' },
  privateToAgentId: null,
  sensitivityTier: includeSensitive ? { not: 'restricted' } : 'normal',
})

const EXTENSION = /^[a-z0-9][a-z0-9._+-]{0,31}$/

const prefixed = (hex: string): string => (hex.startsWith('sha256:') ? hex : `sha256:${hex}`)

/** What a version's file holds, byte for byte. `bytes` is present unless it is a stored file. */
export type RenderedVersion = SyncPageHead & {
  fidelity: FolderSyncFidelity
  bytes: Buffer | null
  attachmentId: string | null
}

/**
 * Hash a stored file that has no `storedSha256` yet, once: its bytes never
 * change, so the digest is kept on the attachment and every later describe —
 * on any replica, after any restart — reads it instead of the bytes. Outside a
 * transaction only: inside one the row lock would be taken after the change
 * journal's lock, which must be a writer's last, so a describe made inside a
 * write hashes and leaves the keeping to the next snapshot.
 */
const hashStoredFile = async (
  client: Client,
  deps: FolderSyncProjectionDeps,
  organizationId: string,
  attachmentId: string,
): Promise<string> => {
  const opened = await deps.fileService.openStream(attachmentId, organizationId)
  if (!opened) throw new Error('A file version\'s stored bytes are missing')
  const digest = prefixed((await digestStream(opened.stream)).sha256)
  if ('$transaction' in client) {
    await client.attachment.updateMany({
      where: { id: attachmentId, organizationId, storedSha256: null }, data: { storedSha256: digest },
    })
  }
  return digest
}

/**
 * Render one version the way the download route serves it. Throws when a
 * spreadsheet cannot be rendered here, or a stored file's bytes are missing.
 */
export const renderVersion = async (
  client: Client,
  deps: FolderSyncProjectionDeps,
  page: Pick<KnowledgePageRecord, 'id' | 'organizationId' | 'kind'>,
  version: Pick<KnowledgePageVersionRecord, 'id' | 'body' | 'attachmentId' | 'sourceContentHash' | 'createdAt'>,
): Promise<RenderedVersion> => {
  if (page.kind === 'document') {
    const rendition = documentRendition(version.body)
    return {
      versionId: version.id, contentHash: prefixed(rendition.sha256), byteLength: rendition.byteLength,
      mime: rendition.mime, extension: rendition.extension, fidelity: rendition.fidelity, bytes: rendition.bytes,
      attachmentId: null,
    }
  }
  if (page.kind === 'spreadsheet') {
    if (!deps.renderSpreadsheet) throw new Error('Spreadsheet renditions are not available here')
    const rendition = await deps.renderSpreadsheet({
      organizationId: page.organizationId, pageId: page.id, versionId: version.id,
      modifiedAt: new Date(version.createdAt),
    })
    return {
      versionId: version.id, contentHash: prefixed(rendition.sha256), byteLength: rendition.byteLength,
      mime: rendition.mime, extension: rendition.extension, fidelity: 'oneway', bytes: rendition.bytes,
      attachmentId: null,
    }
  }
  if (!version.attachmentId) throw new Error('A file version names no stored bytes')
  const attachment = await client.attachment.findFirst({
    where: { id: version.attachmentId, organizationId: page.organizationId },
    select: { filename: true, mime: true, sizeBytes: true, storedSha256: true },
  })
  if (!attachment) throw new Error('A file version\'s stored bytes are missing')
  const meta = fileRenditionMetadata({ attachment, sourceContentHash: version.sourceContentHash })
  const digest = meta.sha256 ? prefixed(meta.sha256)
    : attachment.storedSha256 ?? await hashStoredFile(client, deps, page.organizationId, version.attachmentId)
  return {
    versionId: version.id, contentHash: digest, byteLength: meta.byteLength, mime: meta.mime.slice(0, 255),
    extension: meta.extension && EXTENSION.test(meta.extension) ? meta.extension : null,
    fidelity: 'exact', bytes: null, attachmentId: version.attachmentId,
  }
}

/** A readable page and the version its file holds, or null when the owner may not see it. */
export type ReadablePage = {
  record: KnowledgePageRecord
  /** The head the mirror holds; the published version for a read-only published mirror. */
  head: KnowledgePageVersionRecord | null
  publishedOnly: boolean
}

/**
 * The page as the owner may read it now — every version readable, else the
 * released published body — or null. One query for every version's basis.
 */
export const readMirroredPages = async (
  client: Client,
  deps: FolderSyncProjectionDeps,
  input: {
    viewer: SpaceViewer
    where: Prisma.KnowledgePageWhereInput
    orderBy?: Prisma.KnowledgePageOrderByWithRelationInput
    take?: number
  },
): Promise<{ rows: number; pages: ReadablePage[]; lastId: string | null }> => {
  const rows = await client.knowledgePage.findMany({
    where: input.where, include: pageInclude, orderBy: input.orderBy ?? { id: 'asc' }, ...(input.take ? { take: input.take } : {}),
  })
  if (rows.length === 0) return { rows: 0, pages: [], lastId: null }
  const versions = await client.knowledgePageVersion.findMany({
    where: { pageId: { in: rows.map((row) => row.id) } },
    select: { id: true, pageId: true, basisScopes: true, disclosureSources: true },
  })
  const byPage = new Map<string, typeof versions>()
  for (const version of versions) byPage.set(version.pageId, [...(byPage.get(version.pageId) ?? []), version])
  const disclosure = input.viewer.disclosureViewer ?? null
  const pages: ReadablePage[] = []
  for (const row of rows) {
    const record = mapPage(row)
    // Packages have a browser download contract, not a native folder-sync rendition.
    if (record.kind === 'package') continue
    let readable = readableKnowledgePageFromVersions(record, byPage.get(row.id) ?? [], disclosure)
    if (!readable && disclosure && deps.provider?.releasedPublishedPage) {
      readable = await deps.provider.releasedPublishedPage(record, disclosure)
    }
    if (!readable) continue
    const publishedOnly = readable.publishedReadOnly === true
    const head = publishedOnly ? readable.publishedVersion : readable.latestVersion
    pages.push({ record: readable, head, publishedOnly })
  }
  return { rows: rows.length, pages, lastId: rows.at(-1)!.id }
}

const readOnlyReasonOf = (
  page: ReadablePage, fidelity: FolderSyncFidelity, writable: boolean,
): FolderSyncReadOnlyReason | null => {
  if (fidelity === 'oneway') return 'spreadsheet'
  if (fidelity === 'lossy') return 'document_formatting'
  if (page.publishedOnly) return 'published'
  return writable ? null : 'no_write_access'
}

/** One readable page as the wire describes it. */
export const describePage = async (
  client: Client,
  deps: FolderSyncProjectionDeps,
  page: ReadablePage,
  space: { writable: boolean },
): Promise<SyncPage> => {
  const { record } = page
  if (record.kind === 'package') throw new Error('Wireframe packages are not mirrored by folder sync')
  const base = {
    id: record.id,
    spaceId: record.spaceId,
    parentPageId: record.parentPageId,
    kind: record.kind,
    title: record.title.slice(0, 1000) || 'Untitled',
    revision: record.revision,
    createdAt: new Date(record.createdAt).toISOString(),
  }
  if (record.kind === 'folder') {
    const reason = space.writable && !page.publishedOnly ? null : page.publishedOnly ? 'published' : 'no_write_access'
    return { ...base, head: null, readOnly: reason !== null, readOnlyReason: reason, fidelity: 'exact', notSyncedReason: null }
  }
  const kindFidelity: FolderSyncFidelity = record.kind === 'spreadsheet' ? 'oneway' : 'exact'
  const noBytes = (): SyncPage => {
    const reason = readOnlyReasonOf(page, kindFidelity, space.writable)
    return { ...base, head: null, readOnly: reason !== null, readOnlyReason: reason, fidelity: kindFidelity,
      notSyncedReason: 'no_content_yet' }
  }
  if (!page.head) return noBytes()
  // A file whose stored bytes cannot be read, or a workbook that cannot be
  // rendered, has nothing to put on disk yet; it is never described as gone,
  // which would send the computer's copy to the trash.
  const rendered = await renderVersion(client, deps, record, page.head).catch(() => null)
  if (!rendered) return noBytes()
  const reason = readOnlyReasonOf(page, rendered.fidelity, space.writable)
  const head = {
    versionId: rendered.versionId, contentHash: rendered.contentHash, byteLength: rendered.byteLength,
    mime: rendered.mime, extension: rendered.extension,
  }
  const { fidelity } = rendered
  return { ...base, head, readOnly: reason !== null, readOnlyReason: reason, fidelity, notSyncedReason: null }
}

/** Every version of a page the owner may download, mapped. */
export const readVersion = async (
  client: Client, pageId: string, versionId: string,
): Promise<KnowledgePageVersionRecord | null> => mapVersion(await client.knowledgePageVersion.findFirst({
  where: { id: versionId, pageId }, include: versionInclude,
}))
