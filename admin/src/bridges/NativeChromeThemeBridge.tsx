import { useLayoutEffect } from 'react'
import {
  NATIVE_CHROME_PALETTE_CLASS,
  NATIVE_CHROME_PALETTE_SELECTOR,
  NATIVE_CONTENT_PALETTE_CLASS,
  NATIVE_LIST_SURFACE_EVENT,
  NATIVE_LIST_SURFACE_SELECTOR,
  readNativeChromeTheme,
} from '../lib/native-chrome-theme'
import { isDesktopApp } from '../lib/desktop'
import { publishDesktopChrome } from '../lib/desktop-chrome'
import { ORGANIZATION_THEME_STYLE_ID } from '../lib/theme-storage'

type DesktopChromeWindow = Window & {
  __nessieChromeThemePublisher?: boolean
}

// Only the organisation palette's own <style> changes the colours; <title> and
// meta churn on every route and must not re-post.
const touchesOrganizationTheme = (records: MutationRecord[]): boolean =>
  records.some((record) => {
    const target = record.target.nodeType === 1
      ? record.target as Element
      : record.target.parentElement
    if (target?.closest?.(`#${ORGANIZATION_THEME_STYLE_ID}`)) return true
    return [...record.addedNodes, ...record.removedNodes]
      .some((node) => (node as Element).id === ORGANIZATION_THEME_STYLE_ID)
  })

/**
 * Publishes the chrome palette to the Tauri desktop window through
 * `publishDesktopChrome`. Must render as a direct child of `.admin-frame`: the
 * element it renders is where the palette is read, and styles.css addresses it
 * there.
 */
export const NativeChromeThemeBridge = () => {
  useLayoutEffect(() => {
    if (!isDesktopApp()) return undefined
    const target = window as DesktopChromeWindow
    target.__nessieChromeThemePublisher = true

    const post = (): void => {
      const probe = document.querySelector(NATIVE_CHROME_PALETTE_SELECTOR)
      if (!probe) return
      const palette = getComputedStyle(probe)
      const chrome = readNativeChromeTheme(palette)
      const frame = probe.parentElement
      const focusMode = frame?.classList.contains('focus-mode') ?? false
      const contentProbe = focusMode
        ? frame?.querySelector(`:scope > .${NATIVE_CONTENT_PALETTE_CLASS}`)
          ?? frame?.querySelector(':scope > .admin-shell')
        : null
      const contentStyle = contentProbe ? getComputedStyle(contentProbe) : null
      const content = contentStyle ?? getComputedStyle(document.documentElement)
      publishDesktopChrome(chrome, palette, content, contentStyle ? 'light' : content.colorScheme)
    }

    const handBack = (): void => {
      if (target.__nessieChromeThemePublisher) return
      const content = getComputedStyle(document.documentElement)
      const documentPalette = readNativeChromeTheme(content, { fromPage: false })
      publishDesktopChrome(documentPalette, content, content)
    }

    const rootObserver = new MutationObserver(post)
    rootObserver.observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-theme', 'data-appearance', 'data-device-appearance', 'class'],
    })
    const headObserver = new MutationObserver((records) => {
      if (touchesOrganizationTheme(records)) post()
    })
    headObserver.observe(document.head, { characterData: true, childList: true, subtree: true })
    const frameObserver = new MutationObserver(post)
    const frame = document.querySelector(NATIVE_CHROME_PALETTE_SELECTOR)?.parentElement
    if (frame) frameObserver.observe(frame, { attributes: true, attributeFilter: ['class', 'data-navigation'] })
    let settled: number | undefined
    const onPaletteSettled = (event: TransitionEvent) => {
      if (!(event.target instanceof Element) || !['--sb', '--tx', '--main', 'background-color'].includes(event.propertyName)
        || !event.target.matches('.admin-shell, .admin-topbar, .phone-contextual-root, .resizable-sidebar, aside, ' + NATIVE_LIST_SURFACE_SELECTOR)) return
      window.clearTimeout(settled)
      settled = window.setTimeout(post, 0)
    }
    frame?.addEventListener('transitionend', onPaletteSettled)
    window.addEventListener('load', post)
    window.addEventListener(NATIVE_LIST_SURFACE_EVENT, post)
    post()

    return () => {
      rootObserver.disconnect()
      headObserver.disconnect()
      frameObserver.disconnect()
      frame?.removeEventListener('transitionend', onPaletteSettled)
      window.clearTimeout(settled)
      window.removeEventListener('load', post)
      window.removeEventListener(NATIVE_LIST_SURFACE_EVENT, post)
      delete target.__nessieChromeThemePublisher
      window.setTimeout(handBack, 0)
    }
  }, [])

  return (
    <>
      <span aria-hidden="true" className={NATIVE_CHROME_PALETTE_CLASS} hidden />
      <span aria-hidden="true" className={NATIVE_CONTENT_PALETTE_CLASS} hidden />
    </>
  )
}
