import { openAllowedCallExternalUrl, webViewNavigationDisposition } from './call-external-url'

type WebViewLinkNavigationConfig = {
  adminUrl: string
  jitsiDomain: string
  /** Hands a URL to the OS (the meeting app or system browser). */
  openSystemUrl: (url: string) => Promise<unknown>
  /** Presents a web page in the in-app browser over the shell. */
  openInAppBrowser: (url: string) => Promise<unknown>
  /** Loads an admin-origin address in the shell's own WebView. */
  loadInShell: (url: string) => void
}

type LoadRequest = { isTopFrame: boolean; url: string }

const BROWSER_FAILURE = '[mobile] could not open the in-app browser'

/**
 * The one place the shell decides where a WebView navigation goes. A chat
 * message's link to another site used to be blocked outright, so tapping it
 * did nothing; it now opens in the in-app browser. A new-window request
 * (`target="_blank"`, `window.open`) takes the same path as a top-level
 * navigation, so iOS and Android agree.
 */
export const createWebViewLinkNavigation = (config: WebViewLinkNavigationConfig) => {
  const route = (request: LoadRequest): boolean => {
    const disposition = webViewNavigationDisposition(request, config)
    if (disposition === 'externalize') {
      openAllowedCallExternalUrl(request.url, config, config.openSystemUrl)
    } else if (disposition === 'browse') {
      try {
        void config.openInAppBrowser(request.url).catch(() => console.warn(BROWSER_FAILURE))
      } catch {
        console.warn(BROWSER_FAILURE)
      }
    } else if (disposition === 'block') {
      console.warn('[mobile] blocked top-level WebView navigation outside Nessie')
    }
    return disposition === 'allow'
  }

  return {
    onShouldStartLoadWithRequest: route,
    /** A new window never becomes a second WebView; an admin address loads in place. */
    onOpenWindow: (targetUrl: string): void => {
      if (route({ isTopFrame: true, url: targetUrl })) config.loadInShell(targetUrl)
    },
  }
}
