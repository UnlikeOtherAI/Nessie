import { useLayoutEffect } from 'react'
import {
  isIosPhoneShell,
  isIpadShell,
  isTransparentColour,
  NATIVE_CHROME_PALETTE_CLASS,
  NATIVE_CHROME_PALETTE_SELECTOR,
  NATIVE_CONTENT_PALETTE_CLASS,
  NATIVE_LIST_SURFACE_EVENT,
  NATIVE_LIST_SURFACE_SELECTOR,
  readNativeBackdrop,
  readNativeChatColors,
  readNativeChromeTheme,
  readNativeListPalette,
  type NativeChromeThemeMessage,
} from '../lib/native-chrome-theme'
import { isDesktopApp } from '../lib/desktop'
import { publishDesktopChrome } from '../lib/desktop-chrome'
import { isReactNativeWebView, readNativeShellInfo, supportsNativeChat } from '../lib/native-shell'
import { ORGANIZATION_THEME_STYLE_ID } from '../lib/theme-storage'

type NativeChromeWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  /** Read by the shell's injected script: the page publishes `theme` and `bg`. */
  __nessieChromeThemePublisher?: boolean
}

/**
 * Installed shells that predate `__nessieChromeThemePublisher` still post their
 * own `theme`/`bg` from the document root, re-reading for 600ms after a change
 * (mobile/src/lib/webview-inject.ts). The native side keeps whichever arrived
 * last, so every change is posted again once that window has closed.
 */
export const REPOST_AFTER_LEGACY_SETTLE_MS = 700

const postPalette = (
  bridge: NonNullable<NativeChromeWindow['ReactNativeWebView']>,
  theme: NativeChromeThemeMessage,
  backdrop: string,
): void => {
  bridge.postMessage(JSON.stringify(backdrop ? { ...theme, background: backdrop } : theme))
  if (backdrop) bridge.postMessage(JSON.stringify({ type: 'bg', color: backdrop }))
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
 * Publishes the chrome palette to whichever shell draws chrome of its own: the
 * React Native shell (docs/navigation/native-shell.md, "`theme` and `bg`") and
 * the Tauri desktop window, which takes the same palette through
 * `publishDesktopChrome`. Must render as a direct child of `.admin-frame`: the
 * element it renders is where the palette is read, and styles.css addresses it
 * there.
 */
export const NativeChromeThemeBridge = () => {
  useLayoutEffect(() => {
    if (!isReactNativeWebView() && !isDesktopApp()) return undefined
    const target = window as NativeChromeWindow
    // Ownership, for both shells: the injected React Native script reads it to
    // stand down, and the hand-back below reads it so a bridge that remounts in
    // the same commit never repaints the window with the signed-out palette.
    target.__nessieChromeThemePublisher = true
    const shellInfo = readNativeShellInfo()
    const iosPhone = isIosPhoneShell(shellInfo)
    const ipad = isIpadShell(shellInfo)
    const androidPhone = shellInfo?.platform === 'android' && shellInfo.formFactor !== 'tablet'

    const post = (): void => {
      const probe = document.querySelector(NATIVE_CHROME_PALETTE_SELECTOR)
      if (!probe) return
      const palette = getComputedStyle(probe)
      const chrome = readNativeChromeTheme(palette)
      const frame = probe.parentElement
      const focusMode = frame?.classList.contains('focus-mode') ?? false
      // Read focus work-surface tokens from a non-transitioning probe so the
      // shell receives the complete final palette on frame 0 instead of a mix
      // of settled header colours and mid-transition work/list colours.
      const contentProbe = focusMode
        ? frame?.querySelector(`:scope > .${NATIVE_CONTENT_PALETTE_CLASS}`)
          ?? frame?.querySelector(':scope > .admin-shell')
        : null
      const contentStyle = contentProbe ? getComputedStyle(contentProbe) : null
      const content = contentStyle ?? getComputedStyle(document.documentElement)
      publishDesktopChrome(chrome, palette, content, contentStyle ? 'light' : content.colorScheme)
      const bridge = target.ReactNativeWebView
      if (!bridge) return
      const focusBackground = contentStyle
        ? (contentStyle.getPropertyValue('--main').trim() || contentStyle.backgroundColor)
        : ''
      const focusSurface = focusMode && !isTransparentColour(focusBackground) ? focusBackground : null
      // On a phone in focus mode the channels list uses the paper work surface;
      // everywhere else it follows the navigation scope. Reading from the
      // non-transitioning probes keeps header, list, and chat colours in lockstep.
      const list = document.querySelector(NATIVE_LIST_SURFACE_SELECTOR)
      const phoneFocusList = focusMode && (
        iosPhone || androidPhone
        || Boolean(list?.closest?.('.phone-contextual-root, .phone-navigation-screen'))
      )
      const navigationScope = phoneFocusList ? content : palette
      const probeListSurface = navigationScope.getPropertyValue('--sb').trim()
      const wantsListPalette = Boolean(list)
        || ((iosPhone || ipad || shellInfo?.platform === 'android') && supportsNativeChat(shellInfo))
      const listPalette = wantsListPalette && probeListSurface && !isTransparentColour(probeListSurface)
        ? {
            listSurface: probeListSurface,
            listText: navigationScope.getPropertyValue('--tx').trim() || chrome.text,
            listTextMuted: navigationScope.getPropertyValue('--tx2').trim() || chrome.textMuted,
          }
        : list
          ? readNativeListPalette(getComputedStyle(list))
          : null
      const backdrop = readNativeBackdrop({ focusSurface, ipad, iosPhone, palette })
      postPalette(
        bridge,
        { ...chrome, ...listPalette, chatColors: readNativeChatColors(content, navigationScope) },
        backdrop,
      )
    }

    // Leaving the shell (sign-out) hands the shell back the document's own
    // palette, marked as not the page's chrome. The injected script cannot
    // take over by itself: nothing it observes changes, and its dedupe still
    // holds the palette from before this bridge mounted. Deferred a tick so a
    // bridge that remounts in the same commit keeps ownership without a flash.
    const handBack = (): void => {
      if (target.__nessieChromeThemePublisher) return
      const content = getComputedStyle(document.documentElement)
      const documentPalette = readNativeChromeTheme(content, { fromPage: false })
      // The sign-in doorway has colours of its own; the window follows it out
      // of the shell rather than keeping the chrome of a session that ended.
      publishDesktopChrome(documentPalette, content, content)
      const bridge = target.ReactNativeWebView
      if (!bridge) return
      const bodyBackground = document.body ? getComputedStyle(document.body).backgroundColor : ''
      postPalette(bridge, documentPalette, isTransparentColour(bodyBackground) ? '' : bodyBackground)
    }

    let repost: number | undefined
    const schedule = (): void => {
      post()
      window.clearTimeout(repost)
      repost = window.setTimeout(post, REPOST_AFTER_LEGACY_SETTLE_MS)
    }

    // A theme switch writes `data-theme`; the organisation palette is a
    // <style> in <head>; the frame carries focus mode and the navigation layout.
    const rootObserver = new MutationObserver(schedule)
    rootObserver.observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-theme', 'data-appearance', 'data-device-appearance', 'class'],
    })
    const headObserver = new MutationObserver((records) => {
      if (touchesOrganizationTheme(records)) schedule()
    })
    headObserver.observe(document.head, { characterData: true, childList: true, subtree: true })
    const frameObserver = new MutationObserver(schedule)
    const frame = document.querySelector(NATIVE_CHROME_PALETTE_SELECTOR)?.parentElement
    if (frame) frameObserver.observe(frame, { attributes: true, attributeFilter: ['class', 'data-navigation'] })
    // WebKit can suspend a covered WebView mid-transition while a native sheet is open.
    // Publish the settled list colour when its CSS transition actually finishes.
    let settled: number | undefined
    const onPaletteSettled = (event: TransitionEvent) => {
      if (!(event.target instanceof Element) || !['--sb', '--tx', '--main', 'background-color'].includes(event.propertyName)
        || !event.target.matches('.admin-shell, .admin-topbar, .phone-contextual-root, .resizable-sidebar, aside, ' + NATIVE_LIST_SURFACE_SELECTOR)) return
      window.clearTimeout(settled)
      settled = window.setTimeout(post, 0)
    }
    frame?.addEventListener('transitionend', onPaletteSettled)
    window.addEventListener('load', schedule)
    window.addEventListener(NATIVE_LIST_SURFACE_EVENT, schedule)
    schedule()

    return () => {
      rootObserver.disconnect()
      headObserver.disconnect()
      frameObserver.disconnect()
      frame?.removeEventListener('transitionend', onPaletteSettled)
      window.clearTimeout(settled)
      window.removeEventListener('load', schedule)
      window.removeEventListener(NATIVE_LIST_SURFACE_EVENT, schedule)
      window.clearTimeout(repost)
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
