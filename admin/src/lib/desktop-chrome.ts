import { isDesktopApp } from './desktop'
import { invokeDesktop } from './desktop-invoke'
import type { NativeChromeThemeMessage } from './native-chrome-theme'

const DESKTOP_MAIL_COMMAND_EVENT = 'nessie:mail-menu-command'
const desktopMailCommands = [
  'new_email', 'reply', 'reply_all', 'forward', 'archive', 'mark_unread', 'flag',
] as const

export type DesktopMailCommand = (typeof desktopMailCommands)[number]

/** Listen for Mail menu actions in the main desktop window. */
export const subscribeDesktopMailCommand = (handler: (command: DesktopMailCommand) => void): (() => void) => {
  if (!isDesktopApp()) return () => undefined

  let cancelled = false
  const registration = import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) => {
    if (cancelled) return
    const window = getCurrentWebviewWindow()
    if (window.label !== 'main') return
    return window.listen<{ command?: unknown } | null>(DESKTOP_MAIL_COMMAND_EVENT, ({ payload }) => {
      const command = desktopMailCommands.find((candidate) => candidate === payload?.command)
      if (!cancelled && command) handler(command)
    })
  }).catch(() => undefined)

  return () => {
    if (cancelled) return
    cancelled = true
    void registration.then((unlisten) => unlisten?.()).catch(() => undefined)
  }
}

const workColors = {
  surface: '--main', soft: '--panel-soft', hover: '--main-hover',
  text: '--tx', muted: '--tx2', line: '--line', button: '--accent',
  'on-button': '--on-accent', accent: '--accent', focus: '--accent',
  live: '--danger-text', danger: '--danger-text', 'danger-soft': '--danger-soft',
  scrim: '--scrim',
}

const navColors = {
  'nav-surface': '--rail', 'nav-text': '--tx', 'nav-muted': '--tx2',
  'nav-hover': '--overlay-weak', selected: '--accent-soft',
  'nav-line': '--line',
  'nav-live': '--danger-text', warning: '--warning-text',
}

type PaletteStyle = Pick<CSSStyleDeclaration, 'colorScheme' | 'getPropertyValue'>

const readColors = (style: PaletteStyle, tokens: Record<string, string>) =>
  Object.fromEntries(Object.entries(tokens).map(([key, token]) => [key, style.getPropertyValue(token).trim()]))

/**
 * Hands the Tauri window the chrome the page is drawing, because two parts of
 * it are the shell's to paint and not the page's
 * (`desktop_set_chrome` in desktop/src-tauri/src/shell.rs).
 *
 * **The empty window.** Cmd/Ctrl+R throws the document away, and until the next
 * one paints the window is one flat colour. It was fixed in the bundle at
 * `#2e1132` — the rail of the palette that was default before the Nessie theme
 * — so every reload flashed purple before the admin came back in the person's
 * own colours.
 *
 * **Its appearance.** macOS draws the traffic lights, and the screen-sharing
 * control it inserts beside them while a window is shared, in the window's own
 * `NSAppearance`. Following the system rather than the page, that control
 * rendered as a white block on the dark bar.
 *
 * The palette is the chrome's, read off the same `.native-chrome-palette`
 * element the React Native shell reads, so a theme with its own chrome scope
 * and focus mode both reach the window by CSS alone.
 */
export const publishDesktopChrome = (
  chrome: NativeChromeThemeMessage,
  navigation: PaletteStyle,
  content: PaletteStyle,
  contentScheme = content.colorScheme,
): void => {
  if (!isDesktopApp() || !chrome.headerSurface) return
  void invokeDesktop('desktop_set_chrome', {
    background: chrome.headerSurface,
    scheme: chrome.scheme,
    appearance: {
      ...readColors(content, workColors),
      ...readColors(navigation, navColors),
      'content-scheme': contentScheme,
    },
  }).catch(() => undefined)
}
