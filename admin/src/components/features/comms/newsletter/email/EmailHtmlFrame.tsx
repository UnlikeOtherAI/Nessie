import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The sent email, shown: the renderer's own HTML in a frame of its own, at the
 * width a mail app would give it. The frame runs no script and follows no
 * link — it may only be looked at — so a draft's markup can do nothing to the
 * page around it (docs/standards/newsletter.md → "The email").
 */
export const EmailHtmlFrame = ({ html, scale = 1, title, width }: {
  html: string
  /** Draws the frame smaller without changing the width the email is laid out at. */
  scale?: number
  title: string
  /** The width the email is laid out at, in pixels. */
  width: number
}) => {
  const frame = useRef<HTMLIFrameElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const [height, setHeight] = useState(0)

  // The frame is as tall as the email it holds, so the page scrolls and the frame never does.
  // Pictures and web fonts arrive after the first layout, so the height is watched, not read once.
  const watch = useCallback(() => {
    observer.current?.disconnect()
    const body = frame.current?.contentDocument?.body
    if (!body) return
    const measure = () => setHeight(Math.ceil(body.scrollHeight))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(measure)
    observer.current.observe(body)
  }, [])

  useEffect(() => () => observer.current?.disconnect(), [])

  return (
    <div style={{ height: height * scale, overflow: 'hidden', width: width * scale }}>
      <iframe
        onLoad={watch}
        ref={frame}
        // Same-origin so its height can be read; no `allow-scripts`, so nothing in it runs.
        sandbox="allow-same-origin"
        srcDoc={html}
        style={{
          border: 0, display: 'block', height: Math.max(height, 1), pointerEvents: 'none',
          transform: scale === 1 ? undefined : `scale(${scale})`, transformOrigin: 'top left', width,
        }}
        tabIndex={-1}
        title={title}
      />
    </div>
  )
}
