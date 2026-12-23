import { nativeKelpieClientId } from '../../lib/native-kelpie'
import { useNativeKelpieAvailable } from '../../hooks/useNativeKelpieAvailable'
import { useNativeKelpiePresentation } from '../../facades/kelpie/useNativeKelpiePresentation'
import { buildChannelMessagePath } from '@nessie/schemas'
import { ANDROID_PAGE_HANDOFF_MS, nativeAdminPage, type NativeAdminPage } from '@nessie/screen-bar'
import type { ComponentType } from 'react'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AdminPresentation } from '../../lib/native-admin-presentation'
import { useLocation } from 'react-router-dom'
import {
  isAndroidNativePage, isNativeAdminRoute, nativeClientsSections, nativeStackForm, readNativeShellInfo,
  supportsNativeChat, supportsNativeClientsStack,
  supportsAndroidPages, supportsConversationSections, supportsNativeDevStack, supportsNativeProjectsStack,
  isNativeFinanceRoute, supportsNativeFinanceStack, supportsAdminPhoneStack,
} from '../../lib/native-shell'
import type { ChannelPanel } from '../../lib/interface/catalogue.generated'
import { useNativeShellInfo, useNavigationLayout } from '../../navigation/mobile-shell'
import { getPhoneNavigationScreen } from '../../navigation/phone-navigation'
import { announceNativeStackPainted, nativeStackScopeOf, useNativeSplitStack } from '../../navigation/native-stack'
import { readTeamContentContext, isCurrentTeamContent, subscribeTeamContent, teamContentKey } from '../../lib/team-content-context'
import { getBaseUrl } from '../../lib/api-client'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { teamsFromMe } from '../../lib/teams'
import { appDocumentPath, currentAppFolder, currentTeamPath, sharedBrowserOrigin } from '../../lib/team-path'
import { useTeamSelect } from './useTeamSelect'
import { holdNativeInterfaceForeground } from '../../navigation/native-interface-foreground'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

import {
  NATIVE_INFO_RE, NATIVE_ROOM_RE, NATIVE_UUID_RE, canPresentHomeWebAddress,
  conversationSectionRoute, isNativeInboxPath, nativePresentationLocation,
} from './native-chat-location'
import { isNativeClientsRoute, replacesNativeClientsLocation } from '../../navigation/native-clients-routes'
import { isNativeDevRoute, replacesNativeDevLocation } from '../../navigation/native-dev-routes'
import { isNativeFamilyRoute, replacesNativeFamilyLocation } from '../../navigation/native-family-routes'
import { isNativeProjectsRoute, replacesNativeProjectsLocation } from '../../navigation/native-projects-routes'

export type NativeAdminHost = {
  adminHost?: ComponentType<{ page: NativeAdminPage; publish: AdminPresentation['publish'] }>
}
const NativeConversationSections = lazy(() => import('../../components/features/channels/NativeConversationSections')
  .then(module => ({ default: module.NativeConversationSections })))

const uuidBody = NATIVE_UUID_RE.source.slice(1, -1)
const uuidPattern = NATIVE_UUID_RE
const room = NATIVE_ROOM_RE
const roomSection = new RegExp(`^/channels/${uuidBody}/(?:files|search)/?$`, 'i')
const roomInfo = NATIVE_INFO_RE
const roomTools = new RegExp(`^/channels/${uuidBody}/tools/conversations/?$`, 'i')
export function isNativePhoneChatRoute(path: string) {
  const clean = path.split('?')[0] ?? ''
  return isNativeAdminRoute(path) || isAndroidNativePage(path) || isNativeClientsRoute(clean) || isNativeDevRoute(path)
    || isNativeProjectsRoute(path) || isNativeFinanceRoute(path) || isNativeFamilyRoute(path)
    || (supportsNativeChat() && (clean === '/channels/new' || clean === '/threads'
    || clean === '/unread-messages' || clean === '/alerts'
    || isNativeInboxPath(clean)
    || room.test(clean) || roomSection.test(clean) || roomInfo.test(clean) || roomTools.test(clean)))
}

const draftScopes = new WeakSet<AbortSignal>()

const post = (data: object) => {
  const shell = window as Window & {
    __nessieNativeChatEpoch?: number
    ReactNativeWebView?: { postMessage(s: string): void }
  }
  const epoch = shell.__nessieNativeChatEpoch
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 1) return
  shell.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:chat-preview', ...data, epoch }))
}

// Publish the ledger decision separately from a screen's short-lived credential or menu commands.
export function NativePhoneDestination({ kind }: { kind: 'menu' | 'chat' | 'web' }) {
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  const back = navigation?.resolveBackAction()
  const parent = back?.kind === 'route' ? back.to : null
  const presented = nativePresentationLocation(location)
  const address = presented.pathname + presented.search + presented.hash
  const info = useNativeShellInfo()
  const preview = supportsNativeChat(info)
  const androidPages = supportsAndroidPages(info)
  const clientsAvailable = supportsNativeClientsStack(info)
  // The existing clientsStack handoff covers all installed section presenters.
  const stackScope = clientsAvailable ? nativeStackScopeOf(location.pathname, nativeClientsSections(info)) : false
  const clientsStack = stackScope === 'clients'
    || (stackScope === 'dev' && supportsNativeDevStack(info))
    || (stackScope === 'projects' && supportsNativeProjectsStack(info))
    || (stackScope === 'finance' && supportsNativeFinanceStack(info))
    || (stackScope === 'admin' && supportsAdminPhoneStack(info))
  const apiOrigin = info?.chatApiOrigin
  const stackForm = nativeStackForm(info, clientsStack ? stackScope : false)
  // How deep the screen sits in its own stack. Beside a list column the first
  // detail is the floor, so the shell replaces it rather than pushing over it.
  const depth = getPhoneNavigationScreen(location.pathname, useNavigationLayout())?.depth ?? 0
  useLayoutEffect(() => {
    if ((!preview && !clientsAvailable && !androidPages) || !scope.key || !isCurrentTeamContent(scope)) return
    const destination = { kind, key: location.key, address, parent, depth, generation: scope.generation,
      ...(clientsAvailable ? { clientsStack, clientsSplit: stackForm === 'phone-split', apiOrigin } : androidPages ? { apiOrigin } : {}) }
    const publish = () => {
      post({ destination })
      // The shell keeps a web screen covered until the page has drawn it.
      if (stackForm) announceNativeStackPainted({ key: location.key })
    }
    const clear = () => post({ retireScope: scope.generation })
    publish()
    window.addEventListener('nessie:native-chat-ready', publish)
    scope.signal.addEventListener('abort', clear, { once: true })
    return () => {
      window.removeEventListener('nessie:native-chat-ready', publish)
      scope.signal.removeEventListener('abort', clear)
    }
  }, [scope, location.key, address, depth, kind, parent, preview, clientsAvailable, clientsStack,
    apiOrigin, stackForm, androidPages])
  useLayoutEffect(() => () => {
    if (supportsNativeChat() || supportsNativeClientsStack() || supportsAndroidPages()) {
      post({ retireScope: scope.generation })
    }
  }, [scope])
  return null
}

// Mounted instead of the phone's React route. The installed app owns the screen,
// its API reads, mutations and stream. The signed-in shell owns renewal and navigation.
export function NativePhoneChat({
  path, close, logout, onConfirm, openAccountInWeb, onAndroidPage, onAdminFallback, adminHost: NativeAdmin,
}: NativeAdminHost & {
  onAdminFallback?: (key: string) => void
  onAndroidPage?: (key: string | null) => void
  path: string; close?: () => void; logout?: () => void; onConfirm?: () => void; openAccountInWeb?: () => void
}) {
  const shell = useNativeShellInfo()
  const browserClientId = useNativeKelpieAvailable() ? nativeKelpieClientId() : null
  const [browserThread, setBrowserThread] = useState<{ owner: string; thread: string } | null>(null)
  useNativeKelpiePresentation(browserThread?.thread, browserClientId)
  const { token, me, refreshAccessToken, refreshSession, sessionMode,
    listSignedInAccounts, switchAccount, readCurrentAccountSlot } = useAuthSession()
  const { toggleFocusMode, updating } = useFocusMode()
  const open = useOpenRoute()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const home = path === '/channels-home'
  const cleanPath = path.split('?')[0] ?? ''
  const isRoute = location.pathname === cleanPath
  const sheetFor = !isRoute && isAndroidNativePage(path) ? location.key : undefined
  const picker = isRoute && shell?.channelPanels === 1 && room.test(cleanPath) && !/\/replies\//i.test(cleanPath)
  // A sheet opened over the current route keeps its grant across changes to
  // the underlying location. Its own close handler still owns dismissal.
  const routeKey = !home && isRoute ? location.key : cleanPath
  const presented = nativePresentationLocation(location)
  const routeAddress = isRoute ? presented.pathname + presented.search + presented.hash : undefined
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  const adminPage = isRoute && isNativeAdminRoute(path, shell) ? nativeAdminPage(path) : undefined
  const admin = useMemo(() =>
    adminPage ? new AdminPresentation(path, { routeKey, generation: scope.generation }) : null,
    [adminPage, path, routeKey, scope.generation])
  const [published, setPublished] = useState<{
    routeKey: string; generation: string; model: ChannelPanel; json: string
  } | null>(null)
  const publish = useCallback((json: string) => {
    setPublished({ routeKey, generation: scope.generation, model: JSON.parse(json) as ChannelPanel, json })
  }, [routeKey, scope.generation])
  const sections = picker && published?.routeKey === routeKey && published.generation === scope.generation
    && published.model.id === cleanPath ? published : null
  const routeStateObj = location.state && typeof location.state === 'object' && !Array.isArray(location.state)
    ? location.state as Record<string, unknown> : null
  const highlightMessageId = isRoute && typeof routeStateObj?.highlightMessageId === 'string'
    && uuidPattern.test(routeStateObj.highlightMessageId)
    ? routeStateObj.highlightMessageId : undefined
  const teams = teamsFromMe(me, 'work')
  const { select } = useTeamSelect({ activeTeamId: me?.context.teamId ?? null, onDone: close ?? (() => {}) })
  const current = useRef({ sections, open, close, logout, onConfirm, refreshAccessToken, refreshSession,
    navigation, routeKey,
    routeAddress, routeState: location.state, locationKey: location.key, token, openAccountInWeb,
    listSignedInAccounts, switchAccount, select, teams, toggleFocusMode, updating })
  useLayoutEffect(() => {
    current.current = { sections, open, close, logout, onConfirm, refreshAccessToken, refreshSession,
      navigation, routeKey,
      routeAddress, routeState: location.state, locationKey: location.key, token, openAccountInWeb,
      listSignedInAccounts, switchAccount, select, teams, toggleFocusMode, updating }
  })
  const userId = me?.user.id, teamId = me?.context.teamId, organizationId = me?.context.organizationId
  const sendToken = useRef<((token: string) => void) | undefined>(undefined)
  const signedIn = Boolean(token)
  const splitStack = useNativeSplitStack()
  const companionMenu = !!onAndroidPage && isRoute && shell?.formFactor === 'tablet'
  const canShowNative = isAndroidNativePage(path) || isNativeClientsRoute(path) || isNativeDevRoute(path)
    || isNativeProjectsRoute(path) || isNativeFinanceRoute(path) || supportsNativeChat()
  useLayoutEffect(() => {
    // Only the detail is covered in split layout. Keep the list's publishers active during rotation.
    if (splitStack || home || !signedIn || !canShowNative || !scope.key
      || !isCurrentTeamContent(scope)) return undefined
    const release = holdNativeInterfaceForeground(companionMenu ? 'detail' : 'viewport')
    scope.signal.addEventListener('abort', release, { once: true })
    return () => { scope.signal.removeEventListener('abort', release); release() }
  }, [canShowNative, companionMenu, home, scope, signedIn, splitStack])
  useLayoutEffect(() => {
    if (!scope.key || !userId || !teamId || !organizationId || !signedIn) return
    const clients = isNativeClientsRoute(path)
    const canAdmit = () => admin ? isNativeAdminRoute(path)
      : supportsNativeChat() || isAndroidNativePage(path) || isNativeClientsRoute(path)
        || isNativeDevRoute(path) || isNativeProjectsRoute(path) || isNativeFinanceRoute(path)
    if (scope.key !== teamContentKey({ apiOrigin: getBaseUrl() || window.location.origin, userId,
      organizationId, teamId }) || !canAdmit()) return
    const apiOrigin = readNativeShellInfo()?.chatApiOrigin
    const owner = crypto.randomUUID()
    // A route can leave native chat before the account or team changes. Keep
    // one draft retirement listener for the whole team content admission.
    if (!draftScopes.has(scope.signal)) {
      draftScopes.add(scope.signal)
      scope.signal.addEventListener('abort', () => post({ owner, retireScope: scope.generation }), { once: true })
    }
    let retired = false
    let disconnectAdmin: (() => void) | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let backPending = false
    const isCurrentOwner = () => !retired && current.current.routeKey === routeKey
      && isCurrentTeamContent(scope) && canAdmit()
    const retire = () => {
      if (retired) return
      retired = true
      disconnectAdmin?.()
      setBrowserThread(previous => previous?.owner === owner ? null : previous)
      clearTimeout(watchdog)
      onAndroidPage?.(null)
      post({ owner, retire: true })
    }
    const fallback = () => {
      if (!isCurrentOwner()) return
      if (admin) onAdminFallback?.(routeKey)
      retire()
    }
    const act = (e: Event) => {
      const { open, close, logout, onConfirm, refreshAccessToken, listSignedInAccounts, switchAccount,
        navigation, routeAddress, routeState, locationKey, openAccountInWeb, select, teams } = current.current
      const info = (e as CustomEvent<{ owner: string; id: string; value: string }>).detail
      if (!isCurrentOwner() || info?.owner !== owner) return
      if (info.id === 'admin' && admin && routeAddress === path && typeof info.value === 'string') {
        admin.perform(info.value)
        return
      }
      if (info.id === 'browser-thread') {
        if (browserClientId && uuidPattern.test(info.value)) setBrowserThread({ owner, thread: info.value })
        else setBrowserThread(previous => previous?.owner === owner ? null : previous)
        return
      }
      if (info.id === 'ready') {
        clearTimeout(watchdog)
        onAndroidPage?.(routeKey)
        return
      }
      if (info.id === 'membership-changed' && cleanPath === '/alerts') {
        void current.current.refreshSession().catch(() => undefined)
        return
      }
      if (info.id === 'confirm') {
        if (isRoute && !onConfirm && cleanPath === '/compose/clients-list' && routeAddress === path
          && new URLSearchParams(path.split('?')[1]).get('delete')) {
          void open('/comms/customers?view=people', { replace: true })
          return
        }
        ;(onConfirm ?? close)?.()
        return
      }
      if ((info.id === 'back' || info.id === 'present-web') && sheetFor) {
        if (info.id === 'present-web' && openAccountInWeb) openAccountInWeb()
        else close?.()
        return
      }
      if (info.id === 'back' && isRoute && navigation) {
        const back = navigation.resolveBackAction()
        if (!back || backPending) return
        // UIKit sends this after the controller has already been popped.
        // A local action (e.g. closing a document inside an agent) would
        // leave the visible parent without its active presentation.
        if (admin && back.kind === 'owner' && readNativeShellInfo()?.platform === 'ios') {
          backPending = true
          navigation.performRouteBack()
          return
        }
        backPending = back.kind === 'route'
        navigation.performBackAction(back)
        return
      }
      if (home && info.id === 'present-account-web') {
        ;(window as Window & { __nessieOpenWebAccountMenu?: () => void }).__nessieOpenWebAccountMenu?.()
        return
      }
      if (home && ['present-web', 'channel-section'].includes(info.id)) {
        if (!canPresentHomeWebAddress(info)) return
        void open(info.value, { state: { interfaceChatPresenter: 'web', interfaceChatOriginKey: locationKey } })
        return
      }
      if (info.id === 'channel-section' || (info.id === 'present-web' && info.value && isRoute)) {
        if (routeAddress !== path || !current.current.sections || typeof info.value !== 'string') return
        const entry = { address: routeAddress, key: routeKey, state: routeState }
        const section = conversationSectionRoute(entry, current.current.sections.model, info)
        if (section) void open(section.to, section.options)
        return
      }
      if (info.id === 'present-web' && isRoute && routeAddress) {
        const state = routeState && typeof routeState === 'object' && !Array.isArray(routeState) ? routeState : {}
        void open(routeAddress, { replace: true, state: { ...state, interfaceChatPresenter: 'web' } })
        return
      }
      if (info.id === 'present-account-web' && path === '/account-menu') {
        openAccountInWeb?.()
        return
      }
      if (info.id === 'present-message') {
        if (typeof info.value !== 'string') return
        const [channelId, threadId, rootMessageId, messageId, extra] = info.value.split('/')
        if (!channelId || !threadId || !rootMessageId || !messageId || extra !== undefined) return
        if (![channelId, threadId, rootMessageId, messageId].every(part => uuidPattern.test(part))) return
        const conversation = rootMessageId === messageId
          ? '/channels/' + channelId + '/threads/' + threadId
          : buildChannelMessagePath({ channelId, threadId, rootMessageId, messageId })
        void open(conversation + '?message=' + messageId, {
          state: { interfaceChatPresenter: 'web', highlightMessageId: messageId, interfaceChatOriginKey: routeKey },
        })
        return
      }
      if (info.id === 'accounts' || info.id === 'switch-account') {
        void listSignedInAccounts().then(async accounts => {
          if (!isCurrentOwner()) return
          const others = accounts.filter(account => account.user.id !== userId)
          if (info.id === 'accounts') post({ owner, accounts: others.map(({ user }) => ({
            user: {
              id: user.id, displayName: user.displayName ?? user.email, email: user.email, avatarUrl: user.avatarUrl,
            },
          })) })
          else {
            const account = others.find(account => account.user.id === info.value)
            if (account) { await switchAccount(account.slot); close?.(); void open('/channels', { replace: true }) }
          }
        }).catch(() => post({ owner, accounts: [] }))
      }
      if (info.id === 'switch-team') {
        const team = teams.find(t => t.teamId === info.value)
        if (team) void select(team)
      }
      if (info.id === 'focus' && !current.current.updating) current.current.toggleFocusMode()
      if (info.id === 'close') close?.()
      if (info.id === 'logout') { close?.(); logout?.() }
      if (info.id === 'renew' && sessionMode === 'renewable') {
        void refreshAccessToken().catch(() => {
          if (!isCurrentOwner()) return
          if (onAndroidPage) fallback()
          else post({ owner, routeKey, retire: true, denied: true })
        })
      }
      if (info.id === 'navigate' && info.value !== routeAddress
        && /^\/(?!\/)/.test(info.value) && !/[\\\u0000-\u001f]/.test(info.value)) {
        if (isRoute && (replacesNativeClientsLocation(cleanPath, info.value)
          || replacesNativeFamilyLocation(cleanPath, info.value)
          || replacesNativeDevLocation(cleanPath, info.value)
          || replacesNativeProjectsLocation(cleanPath, info.value)
          || (cleanPath === '/admin/computers/sessions' && nativeAdminPage(info.value) === 'computerSessions'))) {
          void open(info.value, { replace: true, state: routeState })
        } else if (cleanPath === '/channels/new') void open(info.value, { replace: true })
        else {
          close?.()
          const originKey = isRoute ? routeKey : home ? locationKey : null
          void open(info.value, originKey ? { state: { interfaceChatOriginKey: originKey } } : undefined)
        }
      }
    }
    window.addEventListener('nessie:native-chat-navigation', act)
    scope.signal.addEventListener('abort', retire, { once: true })
    sendToken.current = credential => {
      // The timer is for the first frame only. Session restoration may itself
      // take several seconds, and credential refresh must not rearm the timer.
      if (onAndroidPage && watchdog === undefined && isCurrentOwner()) {
        watchdog = setTimeout(fallback, ANDROID_PAGE_HANDOFF_MS)
      }
      if (isCurrentOwner()) post({ owner, path, routeKey, generation: scope.generation, token: credential,
        // The slot names an existing HttpOnly cookie. Imported sessions may never refresh it.
        ...(onAndroidPage && sessionMode === 'renewable' ? { resumeSlot: readCurrentAccountSlot() ?? '' } : {}),
        userId, organizationId, teamId, apiOrigin, sections: current.current.sections?.json ?? '', sheetFor,
        ...(clients || isNativeDevRoute(path) || isNativeProjectsRoute(path) || isNativeFamilyRoute(path)
          || isNativeFinanceRoute(path) || isAndroidNativePage(path) ? {
          routeBase: currentTeamPath(),
          teamGoogleReviewURL: new URL(appDocumentPath('/settings/google?reviewChannel=team'), window.location.origin).href,
        } : {}),
        ...(browserClientId ? { nativeBrowserClientId: browserClientId } : {}),
        ...(highlightMessageId ? { highlightMessageId } : {}),
        messageLinkEntry: new URL(currentAppFolder() + '/login', sharedBrowserOrigin() ?? window.location.origin).href,
        teams: JSON.stringify(current.current.teams.map(({ teamId: id, label, avatarImageUrl: image }) =>
          ({ id, label, image }))) })
    }
    const replay = () => {
      const token = current.current.token
      if (token) sendToken.current?.(token)
      disconnectAdmin?.()
      disconnectAdmin = admin?.connect(adminScreen => {
        if (isCurrentOwner()) post({ owner, adminScreen })
      })
    }
    replay()
    window.addEventListener('nessie:native-chat-ready', replay)
    return () => {
      sendToken.current = undefined
      window.removeEventListener('nessie:native-chat-ready', replay)
      window.removeEventListener('nessie:native-chat-navigation', act)
      scope.signal.removeEventListener('abort', retire)
      retire()
    }
  }, [
    path, cleanPath, routeKey, isRoute, signedIn, userId, teamId, organizationId,
    sessionMode, readCurrentAccountSlot, home, scope, browserClientId, highlightMessageId, onAndroidPage, sheetFor,
    admin, onAdminFallback,
  ])
  useEffect(() => {
    if (token) sendToken.current?.(token)
  }, [path, routeKey, token, userId, teamId, organizationId, sessionMode, sections, highlightMessageId])
  // Creating a template replaces the draft URL while its first test run is starting.
  // Keep the editor mounted. It keys each separate template below this boundary.
  const adminKey = adminPage === 'workflowDesigner' || adminPage === 'newWorkflow' ? 'workflow' : cleanPath
  if (admin && adminPage && NativeAdmin) return <Suspense fallback={null}>
    <NativeAdmin key={scope.generation + adminKey} page={adminPage} publish={admin.publish} />
  </Suspense>
  return picker
    ? <Suspense fallback={null}>
        <NativeConversationSections key={cleanPath} path={cleanPath}
          expanded={supportsConversationSections(shell)} publish={publish} />
      </Suspense> : null
}
