import { isSiteAgentPrivate, isSiteAgentVisible } from './observer.js'

export const SITE_AGENT_SCREENSHOT_MAX_BYTES = 48 * 1024
export const SITE_AGENT_SCREENSHOT_MAX_WIDTH = 1280
export const SITE_AGENT_SCREENSHOT_MAX_HEIGHT = 900
const MAX_CAPTURE_NODES = 20_000
const MAX_CAPTURE_TEXT = 500_000
const MAX_SVG_BYTES = 4 * 1024 * 1024

export type SiteAgentScreenshot = {
  mime: 'image/jpeg'
  dataUrl: string
  width: number
  height: number
}

const unsupported = () => new Error('screenshot_unsupported_content')

const copyRenderedStyle = (source: Element, target: Element, window: Window) => {
  const computed = window.getComputedStyle(source)
  let css = ''
  for (let i = 0; i < computed.length; i += 1) {
    const property = computed.item(i)
    if (property) css += `${property}:${computed.getPropertyValue(property)};`
  }
  target.setAttribute('style', css)
}

/** Clone only the current visible root, never the chat drawer or its scrim. */
const cloneVisibleRoot = async (root: Element, document: Document, signal?: AbortSignal): Promise<Element> => {
  const window = document.defaultView
  if (!window) throw unsupported()
  const clone = root.cloneNode(true) as Element
  const sourceNodes = [root, ...root.querySelectorAll('*')]
  if (sourceNodes.length > MAX_CAPTURE_NODES || (root.textContent?.length ?? 0) > MAX_CAPTURE_TEXT) throw unsupported()
  const cloneNodes = [clone, ...clone.querySelectorAll('*')]
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  for (let index = sourceNodes.length - 1; index >= 0; index -= 1) {
    if (signal?.aborted || !root.isConnected) throw abortError()
    const source = sourceNodes[index]!
    const target = cloneNodes[index]!
    const rect = source.getBoundingClientRect()
    const onScreen = rect.bottom > 0 && rect.top < viewport.height && rect.right > 0 && rect.left < viewport.width
    if (!source.isConnected || !isSiteAgentVisible(source) || isSiteAgentPrivate(source)
      || (source !== root && !onScreen)
      || source.matches('script,style,link[rel="stylesheet"],template,[data-nessie-assistant-panel]')) {
      target.remove()
      continue
    }
    if (source.matches('iframe,canvas,video,object,embed')) throw unsupported()
    copyRenderedStyle(source, target, window)
    if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) {
      // Do not put entered credentials or personal data into a diagnostic image.
      target.removeAttribute('value')
      target.value = ''
      target.removeAttribute('checked')
      target.checked = false
    } else if (source instanceof HTMLTextAreaElement && target instanceof HTMLTextAreaElement) {
      target.textContent = ''
      target.value = ''
    } else if (source instanceof HTMLSelectElement && target instanceof HTMLSelectElement) {
      for (let option = 0; option < source.options.length; option += 1) {
        if (source.options[option]?.selected) target.options[option]?.setAttribute('selected', '')
        else target.options[option]?.removeAttribute('selected')
      }
    }
    if (index > 0 && index % 128 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  }
  return clone
}

const abortError = () => new DOMException('Screenshot cancelled', 'AbortError')

/** Render a bounded current-viewport DOM image. Unsupported browser content fails closed. */
export const captureSiteAgentScreenshot = async (
  document: Document, root: Element, signal?: AbortSignal,
): Promise<SiteAgentScreenshot> => {
  const window = document.defaultView
  if (!window || !root.isConnected || !isSiteAgentVisible(root)) throw unsupported()
  if (signal?.aborted) throw abortError()

  const viewportWidth = Math.max(1, Math.min(window.innerWidth, SITE_AGENT_SCREENSHOT_MAX_WIDTH))
  const viewportHeight = Math.max(1, Math.min(window.innerHeight, SITE_AGENT_SCREENSHOT_MAX_HEIGHT))
  const scale = Math.min(1, viewportWidth / Math.max(1, window.innerWidth),
    viewportHeight / Math.max(1, window.innerHeight))
  const width = Math.max(1, Math.round(window.innerWidth * scale))
  const height = Math.max(1, Math.round(window.innerHeight * scale))
  const page = await cloneVisibleRoot(root, document, signal)
  const offsetX = window.scrollX
  const offsetY = window.scrollY
  const wrapper = document.createElement('div')
  wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml')
  wrapper.style.cssText = `position:absolute;left:${-offsetX}px;top:${-offsetY}px;min-width:${document.documentElement.scrollWidth}px;min-height:${document.documentElement.scrollHeight}px`
  wrapper.append(page)
  const serialized = new XMLSerializer().serializeToString(wrapper)
  if (new TextEncoder().encode(serialized).byteLength > MAX_SVG_BYTES) throw unsupported()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${window.innerWidth} ${window.innerHeight}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`
  const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        error ? reject(error) : resolve()
      }
      const onAbort = () => finish(abortError())
      image.onload = () => finish()
      image.onerror = () => finish(unsupported())
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()
      image.src = blobUrl
    })
    if (signal?.aborted || !root.isConnected) throw abortError()
    const maxDataUrlLength = Math.ceil(SITE_AGENT_SCREENSHOT_MAX_BYTES * 4 / 3) + 64
    let dataUrl = ''
    let outputWidth = width
    let outputHeight = height
    for (let attempt = 0; attempt < 9; attempt += 1) {
      if (signal?.aborted || !root.isConnected) throw abortError()
      const downscale = attempt < 5 ? 1 : Math.pow(0.78, attempt - 4)
      outputWidth = Math.max(1, Math.round(width * downscale))
      outputHeight = Math.max(1, Math.round(height * downscale))
      const canvas = document.createElement('canvas')
      canvas.width = outputWidth
      canvas.height = outputHeight
      const context = canvas.getContext('2d')
      if (!context) throw unsupported()
      context.drawImage(image, 0, 0, outputWidth, outputHeight)
      dataUrl = canvas.toDataURL('image/jpeg', Math.max(0.38, 0.78 - Math.min(attempt, 5) * 0.08))
      if (dataUrl.length <= maxDataUrlLength) break
    }
    const encoded = dataUrl.slice(dataUrl.indexOf(',') + 1)
    if (!dataUrl.startsWith('data:image/jpeg;base64,')
      || Math.ceil(encoded.length * 3 / 4) > SITE_AGENT_SCREENSHOT_MAX_BYTES) throw unsupported()
    return { mime: 'image/jpeg', dataUrl, width: outputWidth, height: outputHeight }
  } catch (error) {
    if (signal?.aborted) throw abortError()
    throw error
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}
