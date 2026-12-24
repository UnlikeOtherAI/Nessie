import { useEffect, useRef } from 'react'
import type { PageFiles } from '../html-file-assets'
import { useInlineHtml } from './useInlineHtml'

/**
 * The page with its scripts running, alone in a frame that can reach neither
 * Nessie nor the network. Its files are written into it, and a link that leads
 * off the page is handed to `onLink`. A form that would be sent is not, and
 * `onForm` hears of it.
 */
export const SealedPageFrame = ({ files, onForm, onLink, onReady, ownBack = false, source, testId, title }: {
  /** Kept the same between renders for as long as the files are the same. */
  files: PageFiles
  onForm?: () => void
  onLink?: (href: string) => void
  /** The page and its pictures are in the frame. */
  onReady?: () => void
  /** Back goes through the parts of the page that were opened. Not where it belongs to the app around it. */
  ownBack?: boolean
  source: string
  testId: string
  title: string
}) => {
  const html = useInlineHtml(source, files, ownBack)
  const shell = useRef<HTMLIFrameElement>(null)
  const port = useRef<MessagePort | null>(null)
  const heard = useRef({ onForm, onLink, onReady })
  heard.current = { onForm, onLink, onReady }
  const latest = useRef({ html, title })
  latest.current = { html, title }
  useEffect(() => {
    if (html === null) return
    port.current?.postMessage({ html, title })
    heard.current.onReady?.()
  }, [html, title])
  useEffect(() => () => port.current?.close(), [])
  const connect = () => {
    port.current?.close()
    const channel = new MessageChannel()
    port.current = channel.port1
    channel.port1.onmessage = event => {
      if (event.data === 'ready' && latest.current.html !== null) channel.port1.postMessage(latest.current)
      // The page can say this at any time. It counts while the person is really pressing something.
      if (navigator.userActivation?.isActive === false) return
      if (typeof event.data?.link === 'string') heard.current.onLink?.(event.data.link)
      if (event.data?.form === true) heard.current.onForm?.()
    }
    // The shell has an opaque origin. Only the empty handshake uses a wildcard.
    shell.current?.contentWindow?.postMessage('open-html-preview', '*', [channel.port2])
  }
  return <iframe title={title} sandbox="allow-forms allow-scripts" referrerPolicy="no-referrer"
    className="h-full w-full border-0 bg-white" data-testid={testId}
    ref={shell} onLoad={connect} src="/html-prototype-preview.html" />
}
