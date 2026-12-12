import { Readable } from 'node:stream'

import { isEmailPictureMime, renderEmailPicture, safeFetch } from '@nessie/runtime'
import { EMAIL_MEDIA_LIMITS } from '@nessie/schemas'
import sanitizeHtml from 'sanitize-html'
import { z } from 'zod'

import { readEmailPictureBytes } from './email-picture-bytes.js'

const MAX_BYTES = EMAIL_MEDIA_LIMITS.animatedGifBytes
const OEMBED = {
  youtube: 'https://www.youtube.com/oembed',
  vimeo: 'https://vimeo.com/api/oembed.json',
  loom: 'https://www.loom.com/v1/oembed',
}
const embedData = z.object({ thumbnail_url: z.string(), title: z.string().optional() })

const oEmbedUrl = (page: URL): URL | null => {
  const host = page.hostname.toLowerCase().replace(/^www\./, '')
  const endpoint = host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' ? OEMBED.youtube
    : host === 'vimeo.com' || host === 'player.vimeo.com' ? OEMBED.vimeo
      : host === 'loom.com' ? OEMBED.loom : null
  if (!endpoint) return null
  const url = new URL(endpoint)
  url.searchParams.set('url', page.href)
  url.searchParams.set('format', 'json')
  return url
}

const openGraph = (html: string) => {
  let thumbnail: string | undefined
  let title: string | undefined
  sanitizeHtml(html, {
    allowedTags: ['meta'],
    allowedAttributes: {},
    nonTextTags: ['script', 'style', 'textarea', 'noscript', 'template'],
    transformTags: { meta: (tagName, attribs) => {
      if (attribs.property?.toLowerCase() === 'og:image') thumbnail ??= attribs.content
      if (attribs.property?.toLowerCase() === 'og:title') title ??= attribs.content
      return { tagName, attribs: {} }
    } },
  })
  return { thumbnail, title }
}

export const readEmailLinkPreview = async (href: string, fetchPicture: typeof safeFetch = safeFetch) => {
  const signal = AbortSignal.timeout(10_000)
  const fetchBytes = async (url: URL, accepts: (mime: string) => boolean) => {
    const response = await fetchPicture(url, { signal }, { redirectPolicy: 'follow' })
    const mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    if (!response.ok || !response.body || !accepts(mime)
      || Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body?.cancel()
      return null
    }
    const bytes = await readEmailPictureBytes(
      Readable.from(response.body as unknown as AsyncIterable<Uint8Array>), MAX_BYTES)
    return bytes?.length ? { bytes, mime, url: response.url || url.href } : null
  }

  try {
    const page = new URL(href)
    if (page.username || page.password || !['https:', 'http:'].includes(page.protocol)) return null
    const embed = oEmbedUrl(page)
    const metadata = await fetchBytes(embed ?? page, (mime) => embed ? mime === 'application/json'
      : mime === 'text/html' || mime === 'application/xhtml+xml')
    if (!metadata) return null
    const contents = metadata.bytes.toString('utf8')
    const parsed = embed ? embedData.safeParse(JSON.parse(contents)) : null
    const detail = parsed ? (parsed.success ? { thumbnail: parsed.data.thumbnail_url, title: parsed.data.title } : null)
      : openGraph(contents)
    if (!detail?.thumbnail) return null
    const picture = new URL(detail.thumbnail, metadata.url)
    if (picture.protocol !== 'https:' && picture.protocol !== 'http:') return null
    const image = await fetchBytes(picture, isEmailPictureMime)
    if (!image || !await renderEmailPicture(image.bytes, image.mime, false)) return null
    return { bytes: image.bytes, mime: image.mime,
      title: detail.title?.trim().slice(0, EMAIL_MEDIA_LIMITS.descriptionCharacters) || null }
  } catch {
    return null
  }
}
