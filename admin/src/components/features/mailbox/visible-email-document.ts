type Bounds = { left: number; top: number; right: number; bottom: number }
const PRIVATE = '[hidden], [inert], [aria-hidden="true"], [data-nessie-private], [data-nessie-site-agent-ignore]'

/** Only this reader's sanitized document is mapped into the parent viewport, including conversation clipping. */
const readerGeometry = (frame: HTMLIFrameElement) => {
  const box = frame.getBoundingClientRect()
  const viewport = frame.ownerDocument.documentElement
  const clip: Bounds = { left: Math.max(0, box.left), top: Math.max(0, box.top),
    right: Math.min(viewport.clientWidth, box.right), bottom: Math.min(viewport.clientHeight, box.bottom) }
  if (!frame.isConnected || frame.closest(PRIVATE) || box.width <= 0 || box.height <= 0) return null
  for (let parent: Element | null = frame; parent; parent = parent.parentElement) {
    const style = frame.ownerDocument.defaultView!.getComputedStyle(parent)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null
    if (/(auto|scroll|hidden|clip)/.test(style.overflow + style.overflowX + style.overflowY)) {
      const bounds = parent.getBoundingClientRect()
      clip.left = Math.max(clip.left, bounds.left); clip.top = Math.max(clip.top, bounds.top)
      clip.right = Math.min(clip.right, bounds.right); clip.bottom = Math.min(clip.bottom, bounds.bottom)
    }
  }
  if (clip.right <= clip.left || clip.bottom <= clip.top) return null
  const scaleX = box.width / frame.offsetWidth, scaleY = box.height / frame.offsetHeight
  const mapped = (rect: DOMRect): Bounds => ({
    left: box.left + (rect.left + frame.clientLeft) * scaleX,
    right: box.left + (rect.right + frame.clientLeft) * scaleX,
    top: box.top + (rect.top + frame.clientTop) * scaleY,
    bottom: box.top + (rect.bottom + frame.clientTop) * scaleY,
  })
  return { clip, mapped }
}

export const emailElementReadable = (element: Element, content: HTMLElement): boolean => {
  if (!element.isConnected || !content.contains(element) || element.closest(PRIVATE)
    || element.closest('style, script, noscript, template, head')) return false
  for (let parent: Element | null = element; parent; parent = parent.parentElement) {
    const style = content.ownerDocument.defaultView!.getComputedStyle(parent)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false
  }
  return true
}

/** Bounded painted text, never srcDoc/textContent wholesale or a general same-origin frame reader. */
export const visibleEmailDocument = (frame: HTMLIFrameElement, content: HTMLElement) => {
  const geometry = readerGeometry(frame)
  const labels = new Map<HTMLAnchorElement, string>()
  if (!geometry || frame.contentDocument !== content.ownerDocument) return { text: '', labels, truncated: false }
  const overlaps = (rect: DOMRect, clip: Bounds, whole = false) => {
    if (rect.width <= 0 || rect.height <= 0) return false
    const box = geometry.mapped(rect)
    return whole ? box.left >= clip.left && box.top >= clip.top && box.right <= clip.right && box.bottom <= clip.bottom
      : box.right > clip.left && box.left < clip.right && box.bottom > clip.top && box.top < clip.bottom
  }
  const walker = content.ownerDocument.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  const range = content.ownerDocument.createRange()
  let node: Node | null, text = '', visited = 0, scanned = 0, truncated = false
  while ((node = walker.nextNode())) {
    if (++visited > 5000 || scanned >= 30000 || text.length >= 12000) { truncated = true; break }
    const parent = node.parentElement
    const value = node.textContent ?? ''
    if (!parent || !value.trim() || !emailElementReadable(parent, content)) continue
    const textStyle = content.ownerDocument.defaultView!.getComputedStyle(parent)
    const transparent = (color: string) => color === 'transparent' || /(?:,|\/)\s*0(?:\.0+)?\s*\)$/u.test(color)
    if (Number.parseFloat(textStyle.fontSize) === 0 || transparent(textStyle.color)
      || transparent(textStyle.getPropertyValue('-webkit-text-fill-color'))) continue
    const clip = { ...geometry.clip }
    for (let ancestor: Element | null = parent; ancestor; ancestor = ancestor.parentElement) {
      const style = content.ownerDocument.defaultView!.getComputedStyle(ancestor)
      if (/(auto|scroll|hidden|clip)/.test(style.overflow + style.overflowX + style.overflowY)) {
        const bounds = geometry.mapped(ancestor.getBoundingClientRect())
        clip.left = Math.max(clip.left, bounds.left); clip.top = Math.max(clip.top, bounds.top)
        clip.right = Math.min(clip.right, bounds.right); clip.bottom = Math.min(clip.bottom, bounds.bottom)
      }
    }
    if (clip.right <= clip.left || clip.bottom <= clip.top) continue
    range.selectNodeContents(node)
    const rects = [...range.getClientRects()]
    if (!rects.some((rect) => overlaps(rect, clip))) continue
    let visible = ''
    if (rects.every((rect) => overlaps(rect, clip, true))) {
      visible = value.slice(0, 12000 - text.length)
      if (visible.length < value.length) truncated = true
    } else {
      for (let index = 0; index < value.length; index++) {
        if (++scanned > 30000 || text.length + visible.length >= 12000) { truncated = true; break }
        range.setStart(node, index); range.setEnd(node, index + 1)
        if ([...range.getClientRects()].some((rect) => overlaps(rect, clip))) visible += value[index]
      }
    }
    if (!visible.trim()) continue
    text += `${visible}\n`
    const anchor = parent.closest<HTMLAnchorElement>('a[href]')
    if (anchor && content.contains(anchor)) labels.set(anchor, (labels.get(anchor) ?? '') + visible)
  }
  return { text, labels, truncated }
}
