import { nativeChannelsHomeEnabled } from './NativeChannelsHome'
import { nativeTeamPickerAvailable } from './NativeTeamPicker'
import { nativeChatCapabilities } from './NativeChatPreview'
import { useRef, type RefObject } from 'react'
import { View } from 'react-native'
import { nativeAdminCacheMessage, nativeAdminDocumentSource, respondToPreviewBlock } from '../../modules/nessie-admin-cache'
import WebView from 'react-native-webview'
import type {
  WebViewTerminatedEvent,
  WebViewRenderProcessGoneEvent,
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewMessageEvent,
} from 'react-native-webview/lib/WebViewTypes'
import { forgetBootMarkerScript } from '../lib/boot-marker'
import { INJECTED } from '../lib/webview-inject'
import {
  nativeAppForegroundScript,
  nativeShellInfoScript,
  type NativeShellInfo,
  wrapNativeWebViewScript,
} from '../lib/native-shell'
import { isNativeVoiceCallAvailable } from '../../modules/nessie-voice-call'
import { isNativeFileExportAvailable } from '../lib/native-file-storage'
import { ADMIN_URL, APP_VARIANT, AUTH_CALLBACK_URL } from '../app-variant'
import { adminOwnsOrigin } from '../lib/variant-identity'
import { NATIVE_BACK_FORWARD_GESTURES } from '../lib/webview-back-gesture'
import { NATIVE_STACK_WEBVIEW_ID } from '../lib/native-stack'

type Props = {
  chatActive?: boolean
  nativeStack: boolean
  appIcon: NativeShellInfo['appIcon']
  backgroundColor: string
  bottomInset: number
  formFactor: NativeShellInfo['formFactor']
  sideTabs: boolean
  initialPushPathResolved: boolean
  nativeAppForeground: RefObject<boolean>
  onCacheFailure: () => void
  onCachePreparing: () => void
  onError: (event: WebViewErrorEvent) => void
  onHttpError: (event: WebViewHttpErrorEvent) => void
  onLoadEnd: () => void
  onLoadStart: (url: string) => void
  onMessage: (event: WebViewMessageEvent) => void
  onOpenWindow: (targetUrl: string) => void
  onContentProcessDidTerminate: (event: WebViewTerminatedEvent) => void
  onRenderProcessGone: (event: WebViewRenderProcessGoneEvent) => void
  onShouldStartLoadWithRequest: (request: ShouldStartLoadRequest) => boolean
  pendingPushPath: string | null
  platform: string
  pushSurfaceClientId: string
  runScript: (script: string) => void
  sourceUri: string
  webRef: RefObject<WebView | null>
  webviewKey: number
}

/** The persistent admin WebView and the native safety boundary around its navigation. */
export const MobileAdminWebView = ({
  appIcon, chatActive, nativeStack,
  backgroundColor,
  bottomInset,
  formFactor,
  sideTabs,
  initialPushPathResolved,
  nativeAppForeground,
  onCacheFailure,
  onCachePreparing,
  onError,
  onHttpError,
  onLoadEnd,
  onLoadStart,
  onMessage,
  onOpenWindow,
  onContentProcessDidTerminate,
  onRenderProcessGone,
  onShouldStartLoadWithRequest,
  pendingPushPath,
  platform,
  pushSurfaceClientId,
  runScript,
  sourceUri,
  webRef,
  webviewKey,
}: Props): React.JSX.Element | null => {
  const cachePhase = useRef<'loading' | 'ready' | 'failed'>('loading')
  const loadCompleted = useRef(false)
  if (!initialPushPathResolved) return null
  const shellInfo = {
    appIcon,
    bottomInset,
    clientId: pushSurfaceClientId,
    channelsHome: nativeChannelsHomeEnabled, teamPicker: nativeTeamPickerAvailable,
    ...nativeChatCapabilities(formFactor),
    formFactor,
    sideTabs,
    pendingPushPath,
    platform,
    voiceCall: isNativeVoiceCallAvailable(),
    connectorAuthorizationAcknowledgement: true,
    fileExport: isNativeFileExportAvailable(),
    authCallbackUrl: AUTH_CALLBACK_URL,
    app: APP_VARIANT.id,
  }
  const bootstrapScript = `window.__nessieNativeAdminOrigin = ${JSON.stringify(new URL(sourceUri).origin)};\n`
    + nativeShellInfoScript(shellInfo)

  const cachedDocument = platform === 'ios' && adminOwnsOrigin(ADMIN_URL) ? nativeAdminDocumentSource(sourceUri) : null
  const endLoad = (): void => {
    if (cachedDocument && (cachePhase.current !== 'ready' || loadCompleted.current)) return
    loadCompleted.current = true
    runScript(nativeAppForegroundScript(nativeAppForeground.current))
    onLoadEnd()
  }
  const installShell = `${bootstrapScript}\n${INJECTED}`
  const beforeLoad = forgetBootMarkerScript + bootstrapScript + (cachedDocument
    ? `\nwindow.__nessieNativeAdminDocumentReady = function () { ${installShell} };` : '')

  const webView = (
    <WebView
      importantForAccessibility={platform === 'android' && chatActive ? 'no-hide-descendants' : 'auto'}
      allowsBackForwardNavigationGestures={NATIVE_BACK_FORWARD_GESTURES}
      // With a native stack the shell owns the ink above the navigation bar. The WebView's
      // fullscreen-video workaround also restores its launch-time ink when a keyboard window appears.
      autoManageStatusBarEnabled={!nativeStack}
      domStorageEnabled
      cacheEnabled
      // WebKit sizes the up/down/done bar over the keyboard for form pages; a
      // chat composer has no fields to step between, so it is only a band of
      // lost height on the iPhone and the iPad.
      hideKeyboardAccessoryView
      injectedJavaScriptBeforeContentLoaded={wrapNativeWebViewScript(beforeLoad)}
      injectedJavaScript={wrapNativeWebViewScript(`${bootstrapScript}\n${INJECTED}`)}
      key={webviewKey}
      // Calling the Personal Assistant captures audio in the WebView. Without
      // this the capture request is refused even once the OS has granted the
      // app microphone access, because WKWebView asks separately on the page's
      // behalf. Same-host only: the WebView's origin whitelist is open, so a
      // navigation away from the admin must not inherit the microphone.
      mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
      mediaPlaybackRequiresUserAction={false}
      onContentProcessDidTerminate={onContentProcessDidTerminate}
      onError={onError}
      onHttpError={onHttpError}
      onLoadEnd={endLoad}
      onLoadStart={(event) => {
        if ('isHistoryUpdate' in event.nativeEvent && event.nativeEvent.isHistoryUpdate === true) return
        cachePhase.current = 'loading'; loadCompleted.current = false
        onLoadStart(event.nativeEvent.url)
      }}
      onMessage={(event) => {
        if (cachedDocument && cachePhase.current === 'loading'
          && respondToPreviewBlock(event.nativeEvent.data, event.nativeEvent.url, ADMIN_URL, runScript)) return
        const phase = cachedDocument && nativeAdminCacheMessage(
          event.nativeEvent.data, event.nativeEvent.url, sourceUri,
        )
        if (!phase) { onMessage(event); return }
        if (cachePhase.current !== 'loading') return
        if (phase === 'preparing') onCachePreparing()
        else if (phase === 'failed') { cachePhase.current = 'failed'; onCacheFailure() }
        else { cachePhase.current = 'ready'; endLoad() }
      }}
      // Without a handler iOS loads a `target="_blank"` link into this
      // WebView, where the navigation guard dropped it, so a chat link did
      // nothing. The shell routes it like any other tap.
      onOpenWindow={(event) => onOpenWindow(event.nativeEvent.targetUrl)}
      onRenderProcessGone={onRenderProcessGone}
      onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
      originWhitelist={['*']}
      // Pull-to-refresh is the web's (docs/navigation/overview.md §13): the WebView's
      // own gesture was iOS-only, forced bounces, reloaded the document from
      // any screen and told the page nothing. The admin owns the pull at the
      // top of a root or detail scroller and does a content-only refetch of the
      // visible page; the full WebView remount stays the "Full refresh" nav
      // button (nessie:full-refresh).
      pullToRefreshEnabled={false}
      ref={webRef}
      renderError={() => <></>}
      // The document never scrolls: `body` is `overflow: hidden` at the live
      // height and every scroller is an element inside it. WKWebView still
      // gives its own scroll view room as the keyboard rises, measured against
      // the frame from before the shell ends it at the keyboard's top
      // (src/lib/keyboard-overlap.ts), so the whole page could be dragged up
      // off the screen, and WebKit panned it there itself to reveal a focused
      // field. With scrolling off, react-native-webview also resets any offset
      // the keyboard forces onto it. Inner scrollers are separate native
      // views and keep scrolling. iOS only: Android resizes the page instead.
      scrollEnabled={platform !== 'ios'}
      sharedCookiesEnabled
      source={cachedDocument ?? { uri: sourceUri }}
      style={{ flex: 1, backgroundColor }}
    />
  )
  // The native stack finds the document by this name and shows it inside its own web screens.
  return <View style={{ flex: 1 }} collapsable={false} testID={NATIVE_STACK_WEBVIEW_ID}
    accessibilityElementsHidden={chatActive}
    importantForAccessibility={chatActive ? 'no-hide-descendants' : 'auto'}>{webView}</View>
}
