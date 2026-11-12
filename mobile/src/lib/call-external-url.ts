import type { NativeShellMessage } from './native-shell-message'

type CallExternalUrlConfig = {
  jitsiDomain: string
}

type WebViewNavigation = {
  isTopFrame?: boolean
  url: string
}

export type WebViewNavigationDisposition = 'allow' | 'externalize' | 'block'

export type OpenExternalMessage = NativeShellMessage & {
  type: 'nessie:open-external'
  url: string
}

const jitsiOrigin = (domain: string): string | null => {
  try {
    const parsed = new URL(`https://${domain.trim()}`)
    if (
      parsed.protocol !== 'https:'
      || !parsed.hostname
      || parsed.username
      || parsed.password
      || parsed.pathname !== '/'
      || parsed.search
      || parsed.hash
    ) return null
    return parsed.origin
  } catch {
    return null
  }
}

export const callProviderOrigins = ({ jitsiDomain }: CallExternalUrlConfig): ReadonlySet<string> => {
  const origins = new Set(['https://meet.google.com', 'https://teams.microsoft.com'])
  const configuredJitsiOrigin = jitsiOrigin(jitsiDomain)
  if (configuredJitsiOrigin) origins.add(configuredJitsiOrigin)
  return origins
}

/** The native shell trusts only its own configured provider origins. */
export const isAllowedCallExternalUrl = (
  value: string,
  config: CallExternalUrlConfig,
): boolean => {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && callProviderOrigins(config).has(parsed.origin)
  } catch {
    return false
  }
}

const isAdminUrl = (value: string, adminUrl: string): boolean => {
  try {
    const url = new URL(value)
    return !url.username && !url.password && url.origin === new URL(adminUrl).origin
  } catch {
    return false
  }
}

/**
 * A document the page made, not a place the app can go.
 *
 * `blob:` and `data:` URLs inherit the creating page's origin, so
 * `new URL('blob:https://app.nessie.works/…').origin` is the admin origin and
 * an origin check waves them through. Following one replaces the whole SPA
 * with the raw file — tapping a transcript attachment blanked the app and lost
 * its navigation state, which read as a crash. These are always page-created
 * documents; the page must handle them itself.
 */
const isPageCreatedDocument = (value: string): boolean => {
  const scheme = value.slice(0, value.indexOf(':') + 1).toLowerCase()
  return scheme === 'blob:' || scheme === 'data:' || scheme === 'filesystem:'
}

/**
 * Only main-frame navigation may leave Nessie's admin origin. Provider origins
 * open in the system browser; every other top-level origin is blocked while
 * embedded content is left alone.
 */
export const webViewNavigationDisposition = (
  request: WebViewNavigation,
  config: CallExternalUrlConfig & { adminUrl: string },
): WebViewNavigationDisposition => {
  // Only an explicit native subframe classification may bypass the main-document policy.
  // Android's legacy navigation callback has no frame metadata.
  if (request.isTopFrame === false) return 'allow'
  if (isPageCreatedDocument(request.url)) return 'block'
  if (isAllowedCallExternalUrl(request.url, config)) return 'externalize'
  return isAdminUrl(request.url, config.adminUrl) ? 'allow' : 'block'
}

export const isOpenExternalMessage = (message: NativeShellMessage): message is OpenExternalMessage =>
  message.type === 'nessie:open-external' && typeof message.url === 'string'

type OpenUrl = (url: string) => Promise<unknown>

/** Open an allowlisted call URL without exposing arbitrary URL launching to the page. */
export const openAllowedCallExternalUrl = (
  url: string,
  config: CallExternalUrlConfig,
  openUrl: OpenUrl,
): boolean => {
  if (!isAllowedCallExternalUrl(url, config)) {
    console.warn('[mobile] blocked non-allowlisted external call URL')
    return false
  }
  try {
    void openUrl(url).catch(() => {
      console.warn('[mobile] could not open allowlisted external call URL')
    })
  } catch {
    console.warn('[mobile] could not open allowlisted external call URL')
  }
  return true
}
