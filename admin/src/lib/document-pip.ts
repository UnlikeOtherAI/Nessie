/**
 * The browser's own picture-in-picture window for arbitrary content
 * (`documentPictureInPicture`, Chromium 116+): an always-on-top window the
 * operating system frames, which a person moves and sizes like any other.
 * Absent in Safari, Firefox and the macOS desktop WebView.
 */
type DocumentPictureInPicture = {
  requestWindow: (options?: { height?: number; width?: number }) => Promise<Window>
  window: Window | null
}

type WindowWithDocumentPip = Window & { documentPictureInPicture?: DocumentPictureInPicture }

export const documentPictureInPicture = (): DocumentPictureInPicture | null =>
  typeof window === 'undefined' ? null : (window as WindowWithDocumentPip).documentPictureInPicture ?? null

/**
 * A new window is a blank document: it has none of the admin's styles, theme
 * or custom appearance. This copies every stylesheet the page has — inline
 * ones as text, linked ones by reference — and the root element's attributes
 * and inline style, which is where the theme and a custom appearance live.
 * It then keeps the root mirrored, so switching theme while the window is
 * open repaints the window too. Returns the cleanup.
 */
export const adoptDocumentAppearance = (target: Document): (() => void) => {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = target.createElement('style')
      style.textContent = Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n')
      target.head.appendChild(style)
    } catch {
      // A cross-origin sheet cannot be read; the window loads it by address.
      if (!sheet.href) continue
      const link = target.createElement('link')
      link.rel = 'stylesheet'
      link.href = sheet.href
      target.head.appendChild(link)
    }
  }
  const mirror = (): void => {
    const source = document.documentElement
    const root = target.documentElement
    for (const attribute of Array.from(root.attributes)) {
      if (!source.hasAttribute(attribute.name)) root.removeAttribute(attribute.name)
    }
    for (const attribute of Array.from(source.attributes)) root.setAttribute(attribute.name, attribute.value)
  }
  mirror()
  const observer = new MutationObserver(mirror)
  observer.observe(document.documentElement, { attributes: true })
  return () => observer.disconnect()
}
