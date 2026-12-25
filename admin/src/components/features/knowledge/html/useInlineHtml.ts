import { useEffect, useRef, useState } from 'react'
import {
  createHtmlAssetReader, createInlineAssetCache, inlineHtmlAssets, type HtmlAssetCache, type PageFiles,
} from '../html-file-assets'

/** The page with its scripts and its pictures inside it, for the sealed frame that runs it. Null until it is ready. */
export const useInlineHtml = (source: string, files: PageFiles, ownBack: boolean): string | null => {
  const [html, setHtml] = useState<string | null>(null)
  const cache = useRef<HtmlAssetCache | null>(null)
  useEffect(() => {
    let cancelled = false
    cache.current ??= createInlineAssetCache()
    void inlineHtmlAssets(source, createHtmlAssetReader(files, cache.current), ownBack).then((ready) => {
      if (!cancelled) setHtml(ready)
    })
    return () => { cancelled = true }
  }, [files, ownBack, source])
  return html
}
