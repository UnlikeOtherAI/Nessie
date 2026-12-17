import { useMemo, useRef, type RefObject } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { useSiteAgentCapabilities } from '../../../hooks/useSiteAgentCapabilities'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { getBaseUrl } from '../../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
import { createFileSiteAgentCapabilities, DOCUMENT_AGENT_FILE_MAX_BYTES } from './file-site-agent'

/** Page-local source access; neither identifiers nor credentials enter tool definitions. */
export const useFileSiteAgent = (root: RefObject<HTMLElement | null>, page: KnowledgePageRecord,
  canWrite: boolean, save: (file: File, baseVersionId: string, baseDraftRevision: number) => Promise<{ id: string }>,
): void => {
  const { token } = useAuthSession()
  const context = readTeamContentContext()
  const latest = useRef({ page, canWrite, save, token, context })
  latest.current = { page, canWrite, save, token, context }
  const version = page.latestVersion?.id
  const revision = page.latestVersion?.draftRevision ?? 0
  const definitions = useMemo(() => {
    if (page.kind !== 'file' || !version || page.publishedReadOnly) return []
    const pageId = page.id
    return createFileSiteAgentCapabilities({
      available: () => latest.current.page.id === pageId && latest.current.page.latestVersion?.id === version
        && (latest.current.page.latestVersion?.draftRevision ?? 0) === revision
        && Boolean(root.current?.isConnected) && isCurrentTeamContent(latest.current.context),
      canWrite: () => latest.current.canWrite && !latest.current.page.publishedReadOnly,
      editing: () => Boolean(root.current?.querySelector('[data-nessie-document-editing]')),
      version: () => latest.current.page.latestVersion?.id,
      read: async signal => {
        const current = latest.current
        const headers = new Headers()
        if (current.token) headers.set('authorization', `Bearer ${current.token}`)
        const response = await fetch(`${getBaseUrl()}${versionDownloadPath(pageId, version, revision)}`, {
          headers, signal: AbortSignal.any([signal, current.context.signal]),
        })
        if (!response.ok || !response.body) throw new Error('document_source_unavailable')
        const reader = response.body.getReader()
        const chunks: Uint8Array[] = []
        let size = 0
        try {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            size += value.length
            if (size > DOCUMENT_AGENT_FILE_MAX_BYTES) throw new Error('document_source_too_large')
            chunks.push(value)
          }
        } finally { await reader.cancel(); reader.releaseLock() }
        const bytes = new Uint8Array(size)
        let offset = 0
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
        const disposition = response.headers.get('content-disposition') ?? ''
        const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
        const quoted = /filename="([^"]+)"/i.exec(disposition)?.[1]
        const filename = encoded ? decodeURIComponent(encoded) : quoted
        if (!filename) throw new Error('document_source_filename_unavailable')
        return { bytes, filename, mime: response.headers.get('content-type') ?? 'application/octet-stream' }
      },
      save: async (file, baseVersionId) => {
        try { return await latest.current.save(file, baseVersionId, revision) }
        catch (error) {
          if (error instanceof ApiClientError && error.code === 'KNOWLEDGE_FILE_VERSION_CONFLICT') {
            return { conflict: true }
          }
          throw error
        }
      },
    }).filter(definition => canWrite || definition.annotations?.readOnlyHint)
  }, [page.id, page.kind, page.publishedReadOnly, version, revision, canWrite, root])
  useSiteAgentCapabilities(root, definitions)
}
