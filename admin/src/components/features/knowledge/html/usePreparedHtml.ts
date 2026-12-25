import { useEffect, useRef, useState } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { createHtmlAssetCache, type HtmlAssetCache } from '../html-file-assets'
import { prepareHtmlFile, type PreparedHtml } from '../html-file-document'

type Owner = { cache: HtmlAssetCache; listing: string; token: string | null }

/** Every file the page can link to, and the version each one is at. The page's own saves do not count. */
const linkable = (page: KnowledgePageRecord, pages: KnowledgePageRecord[]): string => JSON.stringify(
  pages.filter((item) => item.id !== page.id).map((item) => [item.id, item.title, item.parentPageId,
    item.latestVersion?.id, item.latestVersion?.draftRevision]).sort())

/**
 * The script-free document the viewer draws for `source`, prepared again each
 * time the text changes. The previous document stays on screen until the next
 * one is ready, so typing never blanks the preview, and the files it links to
 * are fetched once for as long as none of them changes. While
 * `held`, the document for this text is left alone once it is on screen,
 * whatever changes around it. While `writing`, the next words are on their way
 * already: the page is drawn without waiting for its pictures, and once more
 * when they are there.
 */
export const usePreparedHtml = (
  source: string,
  page: KnowledgePageRecord,
  pages: KnowledgePageRecord[],
  token: string | null,
  held: boolean,
  writing: boolean,
): { failed: boolean; prepared: PreparedHtml | null } => {
  const [prepared, setPrepared] = useState<PreparedHtml | null>(null)
  const [failed, setFailed] = useState(false)
  const owner = useRef<Owner | null>(null)
  const retired = useRef<HtmlAssetCache[]>([])
  const shown = useRef<string | null>(null)
  const [arrivals, setArrivals] = useState(0)

  useEffect(() => {
    if (held && shown.current === source) return undefined
    // A changed listing may hold newer versions of the linked files: start a
    // fresh cache, and keep the old one until its document has left the frame.
    const listing = linkable(page, pages)
    if (owner.current && (owner.current.listing !== listing || owner.current.token !== token)) {
      retired.current.push(owner.current.cache)
      owner.current = null
    }
    owner.current ??= { cache: createHtmlAssetCache(), listing, token }
    let cancelled = false
    const late: Promise<string | null>[] = []
    void prepareHtmlFile(source, page, pages, token, owner.current.cache,
      writing ? (task) => late.push(task) : undefined).then((value) => {
      if (cancelled) return
      if (late.length) void Promise.race(late).then(() => { if (!cancelled) setArrivals((count) => count + 1) })
      shown.current = value.complete ? value.source : null
      setPrepared(value)
      setFailed(false)
      for (const cache of retired.current.splice(0)) cache.release()
    }).catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [arrivals, held, source, page, pages, token, writing])

  useEffect(() => () => {
    owner.current?.cache.release()
    owner.current = null
    for (const cache of retired.current.splice(0)) cache.release()
  }, [])

  return { failed, prepared }
}
