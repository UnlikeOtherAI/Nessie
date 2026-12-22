import { parseScreenBarMessage, type ScreenBarMessage } from '@nessie/screen-bar'
import { internalAdminPath } from './admin-url'
import {
  isNativeShellPresentationMessage,
  nativeAttentionTotal,
} from '../components/native-shell-presentation'
import {
  isOpenExternalMessage,
} from './call-external-url'
import {
  connectorAuthorizationResultScript,
  isConnectorAuthorizationMessage,
  type ConnectorAuthorizationOpenResult,
} from './connector-authorization'
import { isHapticMessage } from './haptics'
import { isAppIconMessage } from './native-app-icon'
import { isVoiceCallControlMessage, isVoiceCallStartMessage } from './native-voice-call'
import {
  isAuthGateRoute,
  type LastKnownScreen,
  type NativeScreenBarTransition,
} from './native-shell-layout'
import {
  isScreenMessage,
  isScreenTransitionMessage,
} from './native-shell-message'
import type { AppIconVariant } from '../../modules/nessie-app-icon'
import type { NativeVoiceCallProvisioning } from '../../modules/nessie-voice-call'
import type { HapticKind, NativeShellMessage } from './native-shell-message'
import { nativePushPathScript } from './native-shell'
import { tabIndexForSection, TABS } from './tabs'
import type { TabDef } from './tabs'
import { navigationTabIndex, parseNavigationTabs } from './navigation-tabs'

type Input = {
  tabs?: TabDef[]
  setTabs?: (tabs: TabDef[]) => void
  acknowledgePushPath: (path: string) => boolean
  acknowledgeExternalAuthDelivery: (id: number) => void
  currentPathRef: { current: string | null }
  dismissNativeMenus: () => void
  dismissNotifications: () => void
  dispatchPresentation: (message: NativeShellMessage) => void
  ensureNativePushRegistration: () => void
  flushExternalAuthDelivery: () => void
  lastKnownScreen: LastKnownScreen
  /** Where the page stood when it was sent on to a tab: that tab is chosen, whatever the page says of this place. */
  leavingPath?: string | null
  markBooted: () => void
  noteEntryReady?: () => void
  noteBackState: (hasBackDepth: boolean) => void
  noteTransientMenu: (active: boolean) => void
  openConnectorAuthorization: (url: string) => Promise<ConnectorAuthorizationOpenResult>
  openExternalUrl: (url: string) => void
  reconcileNativeAttention: (total: number) => Promise<void>
  replayPendingPushPath: () => string | null
  runExternalAuth: (url: string, state?: string, callbackUrl?: unknown) => Promise<void>
  runScript: (script: string) => void
  setAppIcon: (icon: AppIconVariant) => void
  setNativeVoiceCallMuted: (muted: boolean) => void
  startNativeVoiceCall: (provisioning: NativeVoiceCallProvisioning) => void
  endNativeVoiceCall: () => void
  screenActiveRef: { current: boolean }
  setCurrentPath: (path: string) => void
  setIndex: (value: number | ((current: number) => number)) => void
  setLastKnownScreen: (screen: LastKnownScreen) => void
  setScreenBar: (message: ScreenBarMessage) => void
  startScreenBarTransition: (transition: NativeScreenBarTransition) => void
  triggerHaptic: (kind: HapticKind) => void
}

const pathname = (path: string): string => path.replace(/[?#].*$/, '')

/** Owns typed WebView-to-native bridge messages so the shell stays a layout. */
export const handleNativeShellMessage = (message: NativeShellMessage, input: Input): void => {
  if (message.type === 'nessie:navigation-tabs') {
    const tabs = parseNavigationTabs(message.tabs)
    if (tabs && input.setTabs) {
      input.setTabs(tabs)
      input.setIndex(navigationTabIndex(tabs, input.lastKnownScreen.section, input.currentPathRef.current))
    }
    return
  }
  if (isScreenTransitionMessage(message)) {
    input.startScreenBarTransition({
      direction: message.direction,
      durationMs: message.durationMs,
      from: message.from,
      to: message.to,
    })
    return
  }
  if (message.type === 'nessie:screen-bar') {
    const parsed = parseScreenBarMessage(message)
    if (parsed) input.setScreenBar(parsed)
    return
  }
  if (isScreenMessage(message)) {
    input.screenActiveRef.current = true
    input.setLastKnownScreen({
      depth: message.depth,
      hasBack: message.hasBack,
      section: message.section,
      title: message.title,
      type: message.screenType,
    })
    // nessie:screen supersedes nessie:back-state for hardware Back
    // consumption once it starts arriving — see the back-state branch below.
    input.noteBackState(message.hasBack)
    if (input.leavingPath && pathname(input.leavingPath) === pathname(message.path)) return
    const next = input.tabs ? navigationTabIndex(input.tabs, message.section, message.path)
      : tabIndexForSection(message.section)
    input.setIndex((current) => (current === next ? current : next))
    return
  }
  if (isNativeShellPresentationMessage(message)) {
    input.dispatchPresentation(message)
    if (message.type === 'nessie:attention') {
      void input.reconcileNativeAttention(nativeAttentionTotal(message)).catch(() => undefined)
    }
    return
  }
  // A call is native from the moment the button is pressed: the WebView hands
  // over the credential and never touches the call again, because a locked
  // phone suspends it.
  if (isVoiceCallStartMessage(message)) {
    input.startNativeVoiceCall(message.voiceCall)
    return
  }
  if (isVoiceCallControlMessage(message)) {
    if (message.type === 'nessie:voice-call-end') {
      input.endNativeVoiceCall()
    } else {
      input.setNativeVoiceCallMuted(message.muted === true)
    }
    return
  }
  if (isAppIconMessage(message)) {
    input.setAppIcon(message.icon)
    return
  }
  if (isOpenExternalMessage(message)) {
    input.openExternalUrl(message.url)
    return
  }
  if (isConnectorAuthorizationMessage(message)) {
    void input.openConnectorAuthorization(message.authorizationUrl).then((outcome) => {
      if (message.requestId) {
        input.runScript(connectorAuthorizationResultScript(message.requestId, outcome))
      }
    }, () => {
      if (message.requestId) {
        input.runScript(connectorAuthorizationResultScript(message.requestId, 'failed'))
      }
    })
    return
  }
  if (message.type === 'nessie:external-auth' && typeof message.url === 'string') {
    void input.runExternalAuth(
      message.url,
      typeof message.state === 'string' ? message.state : undefined,
      message.callbackUrl,
    )
    return
  }
  if (message.type === 'nessie:external-auth-ready') {
    input.flushExternalAuthDelivery()
    return
  }
  if (message.type === 'nessie:external-auth-delivered' && typeof message.id === 'number') {
    input.acknowledgeExternalAuthDelivery(message.id)
    input.flushExternalAuthDelivery()
    return
  }
  if (message.type === 'nessie:request-push-registration') {
    const path = input.currentPathRef.current
    if (path && !isAuthGateRoute(path)) input.ensureNativePushRegistration()
    return
  }
  if (message.type === 'nessie:search-overlay') {
    if (message.active) {
      const searchIndex = (input.tabs ?? TABS).findIndex((tab) => tab.key === 'search')
      if (searchIndex !== -1) input.setIndex(searchIndex)
    } else {
      input.setIndex(input.tabs
        ? navigationTabIndex(input.tabs, input.lastKnownScreen.section, input.currentPathRef.current)
        : tabIndexForSection(input.lastKnownScreen.section))
    }
    return
  }
  if (message.type === 'nessie:transient-menu') {
    input.noteTransientMenu(Boolean(message.active))
    if (message.active) input.dismissNativeMenus()
    return
  }
  if (message.type === 'nessie:back-state') {
    // Once nessie:screen has started arriving it is authoritative for back
    // consumption; a plain nessie:back-state kept around during the
    // transition no longer overrides it.
    if (!input.screenActiveRef.current) input.noteBackState(Boolean(message.hasBackDepth))
    return
  }
  if (message.type === 'nessie:entry-ready') {
    input.noteEntryReady?.()
    return
  }
  if (isHapticMessage(message)) {
    input.triggerHaptic(message.haptic)
    return
  }
  if (message.type !== 'nessie:route') return
  const path = internalAdminPath(message.path)
  if (!path) return

  input.markBooted()
  if (isAuthGateRoute(path)) {
    input.setTabs?.(TABS)
    input.setIndex(0)
  }
  input.currentPathRef.current = path
  input.dismissNotifications()
  input.setCurrentPath(path)
  if (isAuthGateRoute(path)) {
    input.dispatchPresentation({ type: 'nessie:project-shortcuts', shortcuts: [] })
  }
  if (input.acknowledgePushPath(path)) {
    input.runScript(nativePushPathScript(null))
  } else {
    input.replayPendingPushPath()
  }
  if (!isAuthGateRoute(path)) input.ensureNativePushRegistration()
}
