import { useEffect } from 'react'

// The authenticated shell owns a viewport, not a scrolling document. Safari
// shrinks and pans its visual viewport for the keyboard without resizing the
// layout viewport (or dvh). Fit the entire fixed frame to that visible rectangle
// rather than adding a second keyboard-sized spacer to each composer.
export const APP_HEIGHT_PROPERTY = '--app-live-height'
export const APP_TOP_PROPERTY = '--app-viewport-top'

export const attachAppViewport = (win: Window = window): (() => void) => {
  const viewport = win.visualViewport
  if (!viewport) return () => {}

  const root = win.document.documentElement
  const previousHeight = root.style.getPropertyValue(APP_HEIGHT_PROPERTY)
  const previousTop = root.style.getPropertyValue(APP_TOP_PROPERTY)
  const apply = (): void => {
    // Pinch zoom changes the visible rectangle too. Keep the unzoomed layout
    // and let the browser pan it; resizing the app would fight magnification.
    if (viewport.scale !== 1 || viewport.height <= 0) return
    root.style.setProperty(APP_HEIGHT_PROPERTY, `${viewport.height}px`)
    root.style.setProperty(APP_TOP_PROPERTY, `${viewport.offsetTop}px`)
  }

  apply()
  viewport.addEventListener('resize', apply)
  viewport.addEventListener('scroll', apply)
  win.addEventListener('resize', apply)
  return () => {
    viewport.removeEventListener('resize', apply)
    viewport.removeEventListener('scroll', apply)
    win.removeEventListener('resize', apply)
    root.style.setProperty(APP_HEIGHT_PROPERTY, previousHeight)
    root.style.setProperty(APP_TOP_PROPERTY, previousTop)
  }
}

// Mounted once in AdminShellLayout. The native iOS shell already reduces the
// WebView frame; its visual and layout viewports agree, so it is sized once.
export const useAppViewport = (): void => {
  useEffect(() => attachAppViewport(window), [])
}
