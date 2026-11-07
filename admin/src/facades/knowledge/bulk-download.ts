import { BULK_DOWNLOAD_MAX_BYTES, exportEntries, uniqueExportPath } from './bulk-export-plan'
import type { ApiClient } from '../../lib/api-client'
import { isKnowledgeHtml } from '../../lib/knowledge-body'
import { assertCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../lib/uploads'
import { fetchKnowledgeSpacePages, type KnowledgePageRecord } from './hooks'
import { versionDownloadPath } from './file-hooks'
import { spreadsheetExportPath } from './spreadsheet-hooks'

export const downloadKnowledgeSelection = async (
  api: ApiClient, token: string | null, spaceId: string, ids: readonly string[], filename: string,
): Promise<void> => {
  const context = readTeamContentContext()
  const pages = await fetchKnowledgeSpacePages(api, spaceId)
  assertCurrentTeamContent(context)
  const entries = exportEntries(pages, ids)
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const names = new Set(entries.filter(entry => entry.page.kind === 'folder')
    .map(entry => entry.directory.toLowerCase()))
  let size = 0
  for (const entry of entries) {
    assertCurrentTeamContent(context)
    const { page } = entry
    if (page.kind === 'folder') { zip.folder(entry.directory); continue }
    let name = entry.directory
    let bytes: Uint8Array
    if (page.kind === 'document') {
      const detail = await api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${page.id}`)
      assertCurrentTeamContent(context)
      const version = detail.publishedReadOnly ? detail.publishedVersion
        : detail.latestVersion ?? detail.publishedVersion
      if (typeof version?.body !== 'string') throw new Error('Document body unavailable')
      name += isKnowledgeHtml(version.body) ? '.html' : '.md'
      bytes = new TextEncoder().encode(version.body)
    } else if (page.kind === 'package') {
      name = name.replace(/(?:\.wf)?(?:\.zip)?$/iu, '') + '.wf.zip'
      bytes = await readExportBytes(`/api/knowledge-base/pages/${page.id}/package/download`,
        token, BULK_DOWNLOAD_MAX_BYTES - size, context)
    } else {
      const version = page.latestVersion ?? page.publishedVersion
      if (!version) throw new Error('Document version unavailable')
      const path = page.kind === 'spreadsheet'
        ? spreadsheetExportPath(page.id, 'xlsx', { versionId: version.id })
        : versionDownloadPath(page.id, version.id)
      if (page.kind === 'spreadsheet') name += '.xlsx'
      bytes = await readExportBytes(path, token, BULK_DOWNLOAD_MAX_BYTES - size, context)
    }
    size += bytes.byteLength
    if (size > BULK_DOWNLOAD_MAX_BYTES) throw new RangeError('export-size')
    // Export extensions can collide with an uploaded file's complete name.
    name = uniqueExportPath(name, names)
    zip.file(name, bytes)
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' }, () => assertCurrentTeamContent(context))
  await saveDownloadBlob(blob, filename, context)
}
