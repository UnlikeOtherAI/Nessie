import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { emailHtmlDocument } from './email-html-document'
import { useEmailHtmlSiteAgent } from './useEmailHtmlSiteAgent'

/** Email CSS belongs to its document. Only the parent measures it; sender scripts cannot run. */
export const EmailHtmlFrame = ({
  darkContrast = false,
  html,
  imagesLoaded,
  inlineDataImages = false,
  title,
}: {
  darkContrast?: boolean
  html: string
  imagesLoaded: boolean
  inlineDataImages?: boolean
  title: string
}) => {
  const frame = useRef<HTMLIFrameElement>(null)
  const dispose = useRef<(() => void) | undefined>(undefined)
  const [height, setHeight] = useState(1)
  const [focused, setFocused] = useState(false)
  useTranscriptRowRetention(focused)
  const rendered = useMemo(() => {
    const id = crypto.randomUUID()
    return { id, document: emailHtmlDocument(html, imagesLoaded, id, inlineDataImages, darkContrast) }
  }, [darkContrast, html, imagesLoaded, inlineDataImages])
  useEmailHtmlSiteAgent(frame, rendered.id)
  const loaded = useCallback(() => {
    dispose.current?.()
    const element = frame.current
    const content = element?.contentDocument?.getElementById('nessie-email-content')
    if (!element || !content) return
    let animation = 0
    let measuredWidth = -1
    const measure = () => {
      cancelAnimationFrame(animation)
      animation = requestAnimationFrame(() => {
        const width = element.clientWidth
        if (measuredWidth !== width) {
          content.style.width = '100%'
          content.style.transform = ''
          measuredWidth = width
        }
        const naturalWidth = Math.max(width, content.scrollWidth)
        const scale = width > 0 ? Math.min(1, width / naturalWidth) : 1
        if (scale < 1) {
          content.style.width = `${naturalWidth}px`
          content.style.transform = `scale(${scale})`
        }
        setHeight(Math.max(1, Math.ceil(content.scrollHeight * scale)))
      })
    }
    const childDocument = content.ownerDocument
    const focus = () => setFocused(true)
    const blur = () => setFocused(false)
    const crossBoundary = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      const controls = [...childDocument.querySelectorAll<HTMLElement>('a[href],button,input,textarea,select,[tabindex]')]
        .filter((node) => node.tabIndex >= 0 && node.getClientRects().length > 0)
      const edge = event.shiftKey ? controls[0] : controls.at(-1)
      if (event.target !== edge) return
      // The existing sandbox is same-origin and script-free. Forward only the
      // focus boundary to the host, leaving links and in-frame Tab untouched.
      if (!element.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Tab', shiftKey: event.shiftKey, bubbles: true, cancelable: true,
      }))) event.preventDefault()
    }
    childDocument.addEventListener('focusin', focus)
    childDocument.defaultView?.addEventListener('focus', focus)
    childDocument.defaultView?.addEventListener('blur', blur)
    childDocument.addEventListener('keydown', crossBoundary)
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    observer.observe(element)
    content.addEventListener('load', measure, true)
    content.addEventListener('error', measure, true)
    measure()
    dispose.current = () => {
      observer.disconnect()
      cancelAnimationFrame(animation)
      childDocument.removeEventListener('focusin', focus)
      childDocument.defaultView?.removeEventListener('focus', focus)
      childDocument.defaultView?.removeEventListener('blur', blur)
      childDocument.removeEventListener('keydown', crossBoundary)
      content.removeEventListener('load', measure, true)
      content.removeEventListener('error', measure, true)
    }
  }, [])
  useEffect(() => () => dispose.current?.(), [])
  return <iframe className="email-html-frame" ref={frame} onLoad={loaded} srcDoc={rendered.document}
    title={title} scrolling="no" referrerPolicy="no-referrer" style={{ height }}
    sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" />
}
