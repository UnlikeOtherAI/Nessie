import { isSiteAgentPrivate, isSiteAgentVisible } from './observer.js'

export const SITE_AGENT_SCREENSHOT_MAX_BYTES = 48 * 1024
export const SITE_AGENT_SCREENSHOT_MAX_WIDTH = 1280
export const SITE_AGENT_SCREENSHOT_MAX_HEIGHT = 900
const MAX_CAPTURE_NODES = 20_000
const MAX_CAPTURE_TEXT = 500_000
const MAX_SVG_BYTES = 4 * 1024 * 1024
const SCREENSHOT_PRIVATE = [
  '[data-nessie-private]', '[data-nessie-site-agent-ignore]', '[hidden]', '[inert]',
].join(',')
const STATIC_SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline',
  'polygon', 'text', 'tspan', 'title', 'defs', 'use', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'stop'])

export type SiteAgentScreenshot = {
  mime: 'image/jpeg'
  dataUrl: string
  width: number
  height: number
}

const unsupported = () => new Error('screenshot_unsupported_content')
const hasExternalResource = (value: string): boolean => {
  const urls = value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)
  for (const match of urls) {
    const resource = match[2]
    if (!resource || resource.startsWith('data:')) continue
    return true
  }
  return false
}

const isScreenshotCredential = (element: Element): boolean => {
  const tokens = (element.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/)
  const privateAutocomplete = ['username', 'webauthn', 'current-password', 'new-password', 'one-time-code']
  return tokens.some((token) => privateAutocomplete.includes(token) || token.startsWith('cc-'))
}

const isDecorativeSvg = (element: Element): boolean => {
  const svg = element.closest('svg[aria-hidden="true"]')
  if (!svg || element.closest('[aria-hidden="true"]') !== svg || element.closest(SCREENSHOT_PRIVATE)) return false
  for (let current: Element | null = element; current && current !== svg; current = current.parentElement) {
    if (!STATIC_SVG_TAGS.has(current.localName.toLowerCase())) return false
  }
  if ([svg, ...svg.querySelectorAll('*')].some((node) => ['animate', 'animatetransform', 'animatemotion', 'set',
    'foreignobject'].includes(node.localName.toLowerCase()))) return false
  const window = element.ownerDocument.defaultView
  return Boolean(window && [svg, ...svg.querySelectorAll('*')]
    .every((node) => window.getComputedStyle(node).animationName === 'none'))
}

const isScreenshotVisible = (element: Element): boolean => {
  const decorativeSvg = isDecorativeSvg(element)
  if (element.matches(SCREENSHOT_PRIVATE) || element.closest(SCREENSHOT_PRIVATE)) return false
  const ariaHidden = element.closest('[aria-hidden="true"]')
  if (ariaHidden && !decorativeSvg) return false
  if (element instanceof HTMLInputElement && ['password', 'hidden'].includes(element.type)) return false
  const editableContent = Boolean(element.closest('[contenteditable]'))
  if (isSiteAgentPrivate(element) && !decorativeSvg && !editableContent) return false
  if (element.getClientRects().length === 0) return false
  for (let current: Element | null = element; current; current = current.parentElement) {
    const style = element.ownerDocument.defaultView?.getComputedStyle(current)
    if (style?.visibility === 'hidden' || style?.visibility === 'collapse' || style?.display === 'none'
      || style?.opacity === '0') return false
  }
  return true
}

const copyRenderedStyle = (source: Element, target: Element, window: Window) => {
  const computed = window.getComputedStyle(source)
  let css = ''
  for (let i = 0; i < computed.length; i += 1) {
    const property = computed.item(i)
    if (property) css += `${property}:${computed.getPropertyValue(property)};`
    if (css.length > MAX_SVG_BYTES) throw unsupported()
  }
  target.setAttribute('style', css)
  return { computed, css }
}

const styleHasUnsafeResource = (style: CSSStyleDeclaration): boolean => {
  for (let index = 0; index < style.length; index += 1) {
    if (hasExternalResource(style.getPropertyValue(style.item(index)))) return true
  }
  return false
}

const inlineImage = (source: HTMLImageElement, target: HTMLImageElement, document: Document) => {
  const sourceUrl = source.currentSrc || source.src
  if (sourceUrl) {
    try {
      if (new URL(sourceUrl, document.location.href).origin !== document.location.origin) throw unsupported()
    } catch { throw unsupported() }
  }
  if (!source.complete || source.naturalWidth === 0) throw unsupported()
  const imageScale = Math.min(1, 4096 / source.naturalWidth, 4096 / source.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.naturalWidth * imageScale))
  canvas.height = Math.max(1, Math.round(source.naturalHeight * imageScale))
  const context = canvas.getContext('2d')
  if (!context) throw unsupported()
  try {
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    target.src = canvas.toDataURL('image/png')
  } catch { throw unsupported() }
  target.removeAttribute('srcset')
  target.removeAttribute('sizes')
  target.removeAttribute('crossorigin')
}

const waitForImage = async (image: HTMLImageElement, window: Window, signal?: AbortSignal) => {
  const wait = (eventNames: string[], deadlineMs: number) => new Promise<void>((resolve, reject) => {
    let timer: number | undefined
    const cleanup = () => {
      if (timer !== undefined) window.clearTimeout(timer)
      for (const name of eventNames) image.removeEventListener(name, onLoad)
      signal?.removeEventListener('abort', onAbort)
    }
    const finish = (error?: Error) => {
      cleanup()
      error ? reject(error) : resolve()
    }
    const onLoad = () => finish()
    const onAbort = () => finish(abortError())
    image.addEventListener('load', onLoad, { once: true })
    image.addEventListener('error', onLoad, { once: true })
    signal?.addEventListener('abort', onAbort, { once: true })
    timer = window.setTimeout(() => finish(unsupported()), deadlineMs)
    if (signal?.aborted) onAbort()
  })

  if (signal?.aborted) throw abortError()
  if (!image.complete) await wait(['load', 'error'], 1_500)
  if (signal?.aborted) throw abortError()
  if (!image.complete || image.naturalWidth === 0) throw unsupported()
  let timer: number | undefined
  let abortListener: (() => void) | undefined
  const abortPromise = new Promise<never>((_resolve, reject) => {
    abortListener = () => reject(abortError())
    signal?.addEventListener('abort', abortListener, { once: true })
  })
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => reject(unsupported()), 1_500)
  })
  try {
    await Promise.race([image.decode(), abortPromise, deadline])
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
    if (abortListener) signal?.removeEventListener('abort', abortListener)
  }
  if (signal?.aborted) throw abortError()
}

/** Clone only the current visible root, never the chat drawer or its scrim. */
const cloneVisibleRoot = async (root: Element, document: Document, signal?: AbortSignal): Promise<Element> => {
  const window = document.defaultView
  if (!window) throw unsupported()
  const clone = root.cloneNode(true) as Element
  const renderedStyles = new Map<string, string>()
  const renderedStyleRules: string[] = []
  const pseudoRules: string[] = []
  let serializedStyleBytes = 0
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
    if (!source.isConnected || !isScreenshotVisible(source) || isScreenshotCredential(source)
      || (source !== root && !onScreen)
      || source.matches('script,style,link[rel="stylesheet"],template,[data-nessie-assistant-panel]')) {
      target.remove()
      continue
    }
    if (source.shadowRoot?.childNodes.length && onScreen) throw unsupported()
    if (source.matches('iframe,video,object,embed')) throw unsupported()
    if (source.matches('image')) {
      const href = source.getAttribute('href') ?? source.getAttribute('xlink:href')
      if (href && !href.startsWith('data:')) throw unsupported()
    } else if (source.matches('use')) {
      const href = source.getAttribute('href') ?? source.getAttribute('xlink:href')
      if (href && !href.startsWith('#') && !href.startsWith('data:')) throw unsupported()
    }
    const rendered = copyRenderedStyle(source, target, window)
    let className = renderedStyles.get(rendered.css)
    if (!className) {
      className = `nessie-capture-${renderedStyles.size}`
      renderedStyles.set(rendered.css, className)
      renderedStyleRules.push(`.${className}{${rendered.css}}`)
      serializedStyleBytes += rendered.css.length + className.length + 4
      if (serializedStyleBytes > MAX_SVG_BYTES) throw unsupported()
    }
    target.setAttribute('class', className)
    target.removeAttribute('style')
    if (source instanceof HTMLImageElement) {
      await waitForImage(source, window, signal)
      inlineImage(source, target as HTMLImageElement, document)
    }
    if (styleHasUnsafeResource(rendered.computed)) throw unsupported()
    for (const pseudo of ['::before', '::after'] as const) {
      const style = window.getComputedStyle(source, pseudo)
      if (style.display === 'none' || style.content === 'none' || style.content === 'normal') continue
      if (styleHasUnsafeResource(style)) throw unsupported()
      const marker = `p${index}${pseudo === '::before' ? 'b' : 'a'}`
      target.setAttribute('data-nessie-capture-pseudo', marker)
      const css = document.createElement('span').style
      for (let property = 0; property < style.length; property += 1) {
        const name = style.item(property)
        css.setProperty(name, style.getPropertyValue(name))
      }
      const rule = `[data-nessie-capture-pseudo="${marker}"]${pseudo}{${css.cssText}}`
      serializedStyleBytes += rule.length
      if (serializedStyleBytes > MAX_SVG_BYTES) throw unsupported()
      pseudoRules.push(rule)
    }
    if (source instanceof HTMLInputElement && target instanceof HTMLInputElement) {
      target.setAttribute('value', source.value)
      if (source.checked) target.setAttribute('checked', '')
      else target.removeAttribute('checked')
    } else if (source instanceof HTMLTextAreaElement && target instanceof HTMLTextAreaElement) {
      target.textContent = source.value
    } else if (source instanceof HTMLSelectElement && target instanceof HTMLSelectElement) {
      for (let option = 0; option < source.options.length; option += 1) {
        if (source.options[option]?.selected) target.options[option]?.setAttribute('selected', '')
        else target.options[option]?.removeAttribute('selected')
      }
    }
    if (source instanceof HTMLCanvasElement && target instanceof HTMLCanvasElement) {
      if (source.width > 4096 || source.height > 4096 || source.width * source.height > 16_777_216) throw unsupported()
      let dataUrl: string
      try { dataUrl = source.toDataURL('image/png') } catch { throw unsupported() }
      if (!dataUrl.startsWith('data:image/png;base64,') || dataUrl.length > MAX_SVG_BYTES / 2) throw unsupported()
      const image = document.createElement('img')
      image.src = dataUrl
      image.width = source.width
      image.height = source.height
      image.setAttribute('class', target.getAttribute('class') ?? '')
      target.replaceWith(image)
    }
    // ForeignObject must not fetch page URLs again. Image pixels are decoded
    // and inlined above; CSS URL resources fail closed during style inspection.
    for (const attribute of [...target.attributes]) {
      const safeVectorHref = source.matches('image,use') && ['href', 'xlink:href'].includes(attribute.name)
        && (attribute.value.startsWith('#') || attribute.value.startsWith('data:'))
      const inlinedImageSource = source instanceof HTMLImageElement && attribute.name === 'src'
      if (['src', 'srcset', 'sizes', 'href', 'xlink:href', 'poster', 'background'].includes(attribute.name)
        && !inlinedImageSource && !safeVectorHref) target.removeAttribute(attribute.name)
    }
    if (index > 0 && index % 128 === 0) await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  }
  if (renderedStyles.size || pseudoRules.length) {
    const stylesheet = document.createElement('style')
    stylesheet.textContent = [...renderedStyleRules, ...pseudoRules].join('\n')
    clone.prepend(stylesheet)
  }
  if (root !== document.body && root !== document.documentElement) {
    const rootStyle = window.getComputedStyle(root)
    if (['transform', 'translate', 'rotate', 'scale'].some((property) => {
      const value = rootStyle.getPropertyValue(property)
      return value && value !== 'none'
    })) throw unsupported()
    const rect = root.getBoundingClientRect()
    const style = (clone as HTMLElement).style
    style.setProperty('position', 'absolute', 'important')
    style.setProperty('left', `${rect.left + window.scrollX}px`, 'important')
    style.setProperty('top', `${rect.top + window.scrollY}px`, 'important')
    style.setProperty('width', `${rect.width}px`, 'important')
    style.setProperty('height', `${rect.height}px`, 'important')
    style.setProperty('margin', '0', 'important')
    style.setProperty('transform', 'none', 'important')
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
  let fontTimer: number | undefined
  let abortFontWait: (() => void) | undefined
  const abortPromise = new Promise<boolean>((resolve) => {
    abortFontWait = () => resolve(false)
    signal?.addEventListener('abort', abortFontWait, { once: true })
  })
  const fontReady = await Promise.race([document.fonts.ready.then(() => true),
    new Promise<boolean>((resolve) => { fontTimer = window.setTimeout(() => resolve(false), 1_500) }), abortPromise])
  if (fontTimer !== undefined) window.clearTimeout(fontTimer)
  if (abortFontWait) signal?.removeEventListener('abort', abortFontWait)
  if (signal?.aborted) throw abortError()
  if (!fontReady || document.fonts.status === 'loading') throw unsupported()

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
  try {
    const svgBytes = new TextEncoder().encode(svg)
    let binary = ''
    for (let offset = 0; offset < svgBytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...svgBytes.subarray(offset, Math.min(offset + 0x8000, svgBytes.length)))
    }
    const svgDataUrl = `data:image/svg+xml;charset=utf-8;base64,${window.btoa(binary)}`
    const image = new window.Image()
    image.crossOrigin = 'anonymous'
    await new Promise<void>((resolve, reject) => {
      let settled = false
      let renderTimer: number | undefined
      const finish = (error?: Error) => {
        if (settled) return
        settled = true
        if (renderTimer !== undefined) window.clearTimeout(renderTimer)
        signal?.removeEventListener('abort', onAbort)
        error ? reject(error) : resolve()
      }
      const onAbort = () => finish(abortError())
      image.onload = () => finish()
      image.onerror = () => finish(unsupported())
      signal?.addEventListener('abort', onAbort, { once: true })
      renderTimer = window.setTimeout(() => finish(unsupported()), 3_000)
      if (signal?.aborted) onAbort()
      image.src = svgDataUrl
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
      context.fillStyle = '#fff'
      context.fillRect(0, 0, outputWidth, outputHeight)
      const backgroundElements: Element[] = [document.documentElement]
      if (document.body) backgroundElements.push(document.body)
      for (const backgroundElement of backgroundElements) {
        const background = window.getComputedStyle(backgroundElement).backgroundColor
        if (background && background !== 'transparent' && !/rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/i.test(background)) {
          context.fillStyle = background
          context.fillRect(0, 0, outputWidth, outputHeight)
        }
      }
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
    if (error instanceof DOMException && ['SecurityError', 'InvalidStateError', 'EncodingError'].includes(error.name)) {
      throw unsupported()
    }
    throw error
  }
}
