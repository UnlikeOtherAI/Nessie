import { useEffect, useRef, useState } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import {
  createHtmlAssetCache, prepareHtmlFile, type HtmlAssetCache, type PreparedHtml,
} from '../html-file-document'

type Owner = { cache: HtmlAssetCache; pages: KnowledgePageRecord[]; token: string | null }

/**
 * The script-free document the viewer draws for `source`, prepared again each
 * time the text changes. The previous document stays on screen until the next
 * one is ready, so typing never blanks the preview, and the files it links to
 * are fetched once for as long as the folder listing stays the same. While
 * `held`, the document for this text is left alone once it is on screen,
 * whatever changes around it.
 */
export const usePreparedHtml = (
  source: string,
  page: KnowledgePageRecord,
  pages: KnowledgePageRecord[],
  token: string | null,
  held: boolean,
): { failed: boolean; prepared: PreparedHtml | null } => {
  const [prepared, setPrepared] = useState<PreparedHtml | null>(null)
  const [failed, setFailed] = useState(false)
  const owner = useRef<Owner | null>(null)
  const retired = useRef<HtmlAssetCache[]>([])
  const shown = useRef<string | null>(null)

  useEffect(() => {
    if (held && shown.current === source) return undefined
    // A changed listing may hold newer versions of the linked files: start a
    // fresh cache, and keep the old one until its document has left the frame.
    if (owner.current && (owner.current.pages !== pages || owner.current.token !== token)) {
      retired.current.push(owner.current.cache)
      owner.current = null
    }
    owner.current ??= { cache: createHtmlAssetCache(), pages, token }
    let cancelled = false
    void prepareHtmlFile(source, page, pages, token, owner.current.cache).then((value) => {
      if (cancelled) return
      shown.current = value.source
      setPrepared(value)
      setFailed(false)
      for (const cache of retired.current.splice(0)) cache.release()
    }).catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [held, source, page, pages, token])

  useEffect(() => () => {
    owner.current?.cache.release()
    owner.current = null
    for (const cache of retired.current.splice(0)) cache.release()
  }, [])

  return { failed, prepared }
}
