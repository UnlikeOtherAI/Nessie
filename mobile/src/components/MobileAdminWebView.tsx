import { useRef, type RefObject } from 'react'
import { nativeAdminCacheMessage, nativeAdminDocumentSource } from '../../modules/nessie-admin-cache'
import WebView from 'react-native-webview'
import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewMessageEvent,
} from 'react-native-webview/lib/WebViewTypes'
import { INJECTED } from '../lib/webview-inject'
import { nativeDocumentBootstrap, type NativeDocumentBridge } from '../lib/native-document-bridge'
import {
  nativeAppForegroundScript,
  nativeShellInfoScript,
  type NativeShellInfo,
} from '../lib/native-shell'
import { isNativeVoiceCallAvailable } from '../../modules/nessie-voice-call'
import { isNativeFileExportAvailable } from '../lib/native-file-storage'
import { NATIVE_BACK_FORWARD_GESTURES } from '../lib/webview-back-gesture'

type Props = {
  documentBridge: NativeDocumentBridge
  appIcon: NativeShellInfo['appIcon']
  backgroundColor: string
  bottomInset: number
  formFactor: NativeShellInfo['formFactor']
  initialPushPathResolved: boolean
  nativeAppForeground: RefObject<boolean>
  onCacheFailure: () => void
  onCachePreparing: () => void
  onError: (event: WebViewErrorEvent) => void
  onHttpError: (event: WebViewHttpErrorEvent) => void
  onLoadEnd: () => void
  onLoadStart: (url: string) => void
  onMessage: (event: WebViewMessageEvent) => void
  onRenderProcessGone: () => void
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
  documentBridge,
  appIcon,
  backgroundColor,
  bottomInset,
  formFactor,
  initialPushPathResolved,
  nativeAppForeground,
  onCacheFailure,
  onCachePreparing,
  onError,
  onHttpError,
  onLoadEnd,
  onLoadStart,
  onMessage,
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
  const documentBound = useRef(false)
  const loadEnded = useRef(false)
  if (!initialPushPathResolved) return null
  const shellInfo = {
    appIcon,
    bottomInset,
    clientId: pushSurfaceClientId,
    formFactor,
    pendingPushPath,
    platform,
    voiceCall: isNativeVoiceCallAvailable(),
    connectorAuthorizationAcknowledgement: true,
    fileExport: isNativeFileExportAvailable(),
  }
  const bootstrapScript = `window.__nessieNativeAdminOrigin = ${JSON.stringify(new URL(sourceUri).origin)};\n`
    + nativeShellInfoScript(shellInfo)

  const cachedDocument = platform === 'ios' ? nativeAdminDocumentSource(sourceUri) : null
  const endLoad = (): void => {
    if (!documentBound.current || loadCompleted.current) return
    if (cachedDocument ? cachePhase.current !== 'ready' : !loadEnded.current) return
    loadCompleted.current = true
    runScript(nativeAppForegroundScript(nativeAppForeground.current))
    onLoadEnd()
  }
  const installShell = `${bootstrapScript}\n${INJECTED}`
  const beforeLoad = bootstrapScript + (cachedDocument
    ? `\nwindow.__nessieNativeAdminDocumentReady = function () { ${installShell} };` : '')

  return (
    <WebView
      allowsBackForwardNavigationGestures={NATIVE_BACK_FORWARD_GESTURES}
      domStorageEnabled
      cacheEnabled
      // WebKit sizes the up/down/done bar over the keyboard for form pages; a
      // chat composer has no fields to step between, so it is only a band of
      // lost height on the iPhone and the iPad.
      hideKeyboardAccessoryView
      injectedJavaScriptBeforeContentLoaded={nativeDocumentBootstrap(sourceUri, beforeLoad)}
      injectedJavaScriptBeforeContentLoadedForMainFrameOnly
      injectedJavaScript={nativeDocumentBootstrap(sourceUri, `${bootstrapScript}\n${INJECTED}`)}
      injectedJavaScriptForMainFrameOnly
      key={webviewKey}
      // Calling the Personal Assistant captures audio in the WebView. Without
      // this the capture request is refused even once the OS has granted the
      // app microphone access, because WKWebView asks separately on the page's
      // behalf. Same-host only: the WebView's origin whitelist is open, so a
      // navigation away from the admin must not inherit the microphone.
      mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
      mediaPlaybackRequiresUserAction={false}
      onContentProcessDidTerminate={() => { documentBridge.retire(); webRef.current?.reload() }}
      onError={onError}
      onHttpError={onHttpError}
      onLoadEnd={() => { loadEnded.current = true; endLoad() }}
      onLoadStart={(event) => {
        // Android also emits this event for pushState/replaceState. Those keep
        // the same document and must not retire its native capabilities.
        if (platform === 'android' && 'isDocumentStart' in event.nativeEvent
          && event.nativeEvent.isDocumentStart === false) return
        documentBridge.retire()
        documentBound.current = false; loadEnded.current = false
        cachePhase.current = 'loading'; loadCompleted.current = false
        onLoadStart(event.nativeEvent.url)
      }}
      onMessage={(event) => {
        const payload = documentBridge.receive(event.nativeEvent)
        if (!payload || typeof payload !== 'object') return
        if ('type' in payload && payload.type === 'nessie:document-bound') {
          documentBound.current = true; endLoad(); return
        }
        const admitted = { ...event, nativeEvent: { ...event.nativeEvent, data: JSON.stringify(payload) } }
        const phase = cachedDocument && nativeAdminCacheMessage(
          admitted.nativeEvent.data, admitted.nativeEvent.url, sourceUri,
        )
        if (!phase) { onMessage(admitted); return }
        if (cachePhase.current !== 'loading') return
        if (phase === 'preparing') onCachePreparing()
        else if (phase === 'failed') { cachePhase.current = 'failed'; onCacheFailure() }
        else { cachePhase.current = 'ready'; endLoad() }
      }}
      onRenderProcessGone={() => { documentBridge.retire(); onRenderProcessGone() }}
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
}
