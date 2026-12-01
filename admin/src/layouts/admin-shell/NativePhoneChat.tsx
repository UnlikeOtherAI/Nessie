import { buildChannelMessagePath } from '@nessie/schemas'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { replacesClientsLocation } from './native-clients-location'
import { useLocation } from 'react-router-dom'
import { readNativeShellInfo, supportsNativeChat, supportsNativeClients } from '../../lib/native-shell'
import { readTeamContentContext, isCurrentTeamContent, subscribeTeamContent, teamContentKey } from '../../lib/team-content-context'
import { getBaseUrl } from '../../lib/api-client'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { teamsFromMe } from '../../lib/teams'
import { teamGoogleReviewUrl } from '../../facades/mail/settings-path'
import { currentAppFolder, currentTeamPath, sharedBrowserOrigin } from '../../lib/team-path'
import { useTeamSelect } from './useTeamSelect'
import { holdNativeInterfaceForeground } from '../../navigation/native-interface-foreground'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'

const NativeConversationSections = lazy(() => import('../../components/features/channels/NativeConversationSections')
  .then(module => ({ default: module.NativeConversationSections })))

const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
const uuidPattern = new RegExp('^' + uuid + '$', 'i')
const room = new RegExp('^/channels/' + uuid + '(?:/threads/' + uuid + '(?:/replies/' + uuid + ')?)?/?$', 'i')
const roomSection = new RegExp('^/channels/' + uuid + '/(?:files|info|search)/?$', 'i')
export function isNativePhoneChatRoute(path: string) {
  if (readNativeShellInfo()?.channelPanels === 1 && path.endsWith('/info')) return false
  return supportsNativeChat() && (path === '/channels/new' || path === '/threads'
    || path === '/unread-messages' || room.test(path) || roomSection.test(path))
}

let nextRevision = 0
let clientsPublication: { revision: number; key: string; address: string; generation: string } | undefined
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
export function NativePhoneDestination({ kind, viewKey }: {
  viewKey?: string; kind: 'menu' | 'chat' | 'clients' | 'clients-column' | 'web'
}) {
  const location = useLocation()
  const navigation = usePhoneNavigation()
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  const back = navigation?.resolveBackAction()
  const parent = back?.kind === 'route' ? back.to : null
  const address = location.pathname + location.search + location.hash
  useLayoutEffect(() => {
    if (!(supportsNativeChat() || supportsNativeClients()) || !scope.key || !isCurrentTeamContent(scope)) return
    const destination = { kind, viewKey, key: location.key, address, parent, generation: scope.generation }
    const revision = ++nextRevision
    const publish = () => {
      clientsPublication = kind.startsWith('clients') ? { revision, ...destination } : undefined
      post({ destination, revision })
      if (clientsPublication) window.dispatchEvent(new Event('nessie:clients-grant-request'))
    }
    const clear = () => post({ retireScope: scope.generation })
    publish()
    window.addEventListener('nessie:native-chat-ready', publish)
    scope.signal.addEventListener('abort', clear, { once: true })
    return () => {
      if (clientsPublication?.revision === revision) clientsPublication = undefined
      window.removeEventListener('nessie:native-chat-ready', publish)
      scope.signal.removeEventListener('abort', clear)
    }
  }, [scope, location.key, address, kind, parent, viewKey])
  useLayoutEffect(() => () => {
    if (supportsNativeChat() || supportsNativeClients()) {
      post({ retireScope: scope.generation, detach: !scope.signal.aborted })
    }
  }, [scope])
  return null
}

// Mounted instead of the phone's React route. The installed app owns the screen,
// its API reads, mutations and stream. The signed-in shell owns renewal and navigation.
export function NativePhoneChat({ path, close, logout, openAccountInWeb, clientsKey, onDenied, onMounted }: {
  clientsKey?: string; onDenied?: () => void; onMounted?: () => void
  path: string; close?: () => void; logout?: () => void; openAccountInWeb?: () => void
}) {
  const [sections, setSections] = useState('')
  const { token, me, refreshAccessToken, sessionMode, listSignedInAccounts, switchAccount } = useAuthSession()
  const { toggleFocusMode, updating } = useFocusMode()
  const open = useOpenRoute()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const home = path === '/channels-home'
  const isRoute = location.pathname === path
  // A sheet opened over the current route keeps its grant across changes to
  // the underlying location. Its own close handler still owns dismissal.
  const routeKey = !home && isRoute ? location.key : path
  const routeAddress = isRoute ? location.pathname + location.search + location.hash : undefined
  const clients = clientsKey !== undefined
  const ownerKey = clientsKey ?? routeKey
  const supportsSurface = clients ? supportsNativeClients : supportsNativeChat
  const teams = teamsFromMe(me, 'work')
  const { select } = useTeamSelect({ activeTeamId: me?.context.teamId ?? null, onDone: close ?? (() => {}) })
  const current = useRef({ sections, open, close, logout, refreshAccessToken, navigation, ownerKey, routeKey,
    routeAddress, routeState: location.state, token, openAccountInWeb, onDenied, onMounted,
    listSignedInAccounts, switchAccount, select, teams, toggleFocusMode, updating })
  useLayoutEffect(() => {
    current.current = { sections, open, close, logout, refreshAccessToken, navigation, ownerKey, routeKey,
      routeAddress, routeState: location.state, token, openAccountInWeb, onDenied, onMounted,
    listSignedInAccounts, switchAccount, select, teams, toggleFocusMode, updating }
  })
  const userId = me?.user.id, teamId = me?.context.teamId, organizationId = me?.context.organizationId
  const sendToken = useRef<((token: string) => void) | undefined>(undefined)
  const scope = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  const signedIn = Boolean(token)
  useLayoutEffect(() => {
    if (!scope.key || !userId || !teamId || !organizationId || !signedIn) return
    if (scope.key !== teamContentKey({ apiOrigin: getBaseUrl() || window.location.origin, userId,
      organizationId, teamId }) || !supportsSurface()) return
    const apiOrigin = readNativeShellInfo()?.chatApiOrigin
    const owner = crypto.randomUUID()
    const releaseForeground = home || clients ? undefined : holdNativeInterfaceForeground()
    // A route can leave native chat before the account or team changes. Keep
    // one draft retirement listener for the whole team content admission.
    if (!draftScopes.has(scope.signal)) {
      draftScopes.add(scope.signal)
      scope.signal.addEventListener('abort', () => post({ owner, retireScope: scope.generation }), { once: true })
    }
    let retired = false
    let backPending = false
    const isCurrentOwner = () => !retired && current.current.ownerKey === ownerKey
      && isCurrentTeamContent(scope) && supportsSurface()
    const retire = () => {
      if (retired) return
      retired = true
      releaseForeground?.()
      post({ owner, retire: true })
    }
    const act = (e: Event) => {
      const { open, close, logout, refreshAccessToken, listSignedInAccounts, switchAccount,
        navigation, routeKey, routeAddress, routeState, openAccountInWeb, select, teams } = current.current
      const info = (e as CustomEvent<{ owner: string; id: string; value: string; revision?: number
        epoch?: number; routeKey?: string; address?: string; generation?: string }>).detail
      if (!isCurrentOwner() || info?.owner !== owner) return
      if (clients && (!clientsPublication || info.revision !== clientsPublication.revision
        || info.epoch !== (window as Window & { __nessieNativeChatEpoch?: number }).__nessieNativeChatEpoch
        || info.generation !== scope.generation || info.routeKey !== routeKey || info.address !== routeAddress)) return
      if (clients && info.id === 'clients-mounted') { current.current.onMounted?.(); return }
      if (clients && info.id === 'unsupported-clients-page') {
        retire()
        current.current.onDenied?.()
        return
      }
      if (clients && !['back', 'renew', 'navigate'].includes(info.id)) return
      if (info.id === 'back' && isRoute && navigation) {
        const back = navigation.resolveBackAction()
        if (!back || backPending) return
        backPending = back.kind === 'route'
        navigation.performBackAction(back)
        return
      }
      if (home && info.id === 'present-account-web') {
        ;(window as Window & { __nessieOpenWebAccountMenu?: () => void }).__nessieOpenWebAccountMenu?.()
        return
      }
      if (home && ['present-web', 'channel-section'].includes(info.id)) {
        if (typeof info.value === 'string' && /^\/(?!\/)/.test(info.value) && !/[\\\u0000-\u001f]/.test(info.value)) {
          void open(info.value, { state: { interfaceChatPresenter: 'web' } })
        }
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
      if (info.id === 'channel-section' && routeAddress === path && current.current.sections) {
        const model = JSON.parse(current.current.sections) as { id: string; controls: Array<{ id: string }> }
        if (model.id === path && model.controls.some(control => control.id === info.value) && info.value !== 'messages') {
          void open(path + '?tab=' + encodeURIComponent(info.value), { replace: true })
        }
        return
      }
      if (info.id === 'accounts' || info.id === 'switch-account') {
        void listSignedInAccounts().then(async accounts => {
          if (!isCurrentOwner()) return
          const others = accounts.filter(account => account.user.id !== userId)
          if (info.id === 'accounts') post({ owner, accounts: others.map(({ user }) => ({
            user: { id: user.id, displayName: user.displayName ?? user.email },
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
      if (clients && info.id === 'renew' && sessionMode !== 'renewable') {
        retire()
        current.current.onDenied?.()
        return
      }
      if (info.id === 'renew' && sessionMode === 'renewable') {
        void refreshAccessToken().catch(() => {
          if (isCurrentOwner() && (!clients || (info.revision === clientsPublication?.revision
            && routeKey === current.current.routeKey))) {
            post({ owner, routeKey, retire: true, denied: true })
            current.current.onDenied?.()
          }
        })
      }
      if (info.id === 'navigate' && info.value !== routeAddress
        && /^\/(?!\/)/.test(info.value) && !/[\\\u0000-\u001f]/.test(info.value)) {
        if (clients && replacesClientsLocation(path, info.value)) {
          void open(info.value, { replace: true, state: routeState })
        } else if (path === '/channels/new') void open(info.value, { replace: true })
        else {
          close?.()
          void open(info.value, isRoute ? { state: { interfaceChatOriginKey: routeKey } } : undefined)
        }
      }
    }
    window.addEventListener('nessie:native-chat-navigation', act)
    scope.signal.addEventListener('abort', retire, { once: true })
    sendToken.current = credential => {
      const { routeKey, routeAddress } = current.current
      const grantPath = clients ? routeAddress : path
      if (clients && (!clientsPublication || clientsPublication.key !== routeKey
        || clientsPublication.address !== grantPath || clientsPublication.generation !== scope.generation)) return
      if (isCurrentOwner()) post({ owner, path: grantPath, ...(clients && {
        surface: 'clients', viewKey: ownerKey, teamGoogleReviewURL: teamGoogleReviewUrl(),
        routeBase: currentTeamPath(), revision: clientsPublication?.revision,
      }), routeKey, generation: scope.generation, token: credential,
        userId, organizationId, teamId, apiOrigin, sections: current.current.sections,
        messageLinkEntry: new URL(currentAppFolder() + '/login', sharedBrowserOrigin() ?? window.location.origin).href,
        teams: JSON.stringify(current.current.teams.map(({ teamId: id, label, avatarImageUrl: image }) =>
          ({ id, label, image }))) })
    }
    const replay = () => {
      const token = current.current.token
      if (token) sendToken.current?.(token)
    }
    replay()
    window.addEventListener('nessie:native-chat-ready', replay)
    if (clients) window.addEventListener('nessie:clients-grant-request', replay)
    return () => {
      sendToken.current = undefined
      window.removeEventListener('nessie:native-chat-ready', replay)
      window.removeEventListener('nessie:clients-grant-request', replay)
      window.removeEventListener('nessie:native-chat-navigation', act)
      scope.signal.removeEventListener('abort', retire)
      retire()
    }
  }, [path, clients, supportsSurface, ownerKey, isRoute, signedIn, userId, teamId,
    organizationId, sessionMode, home, scope])
  useEffect(() => {
    if (token) sendToken.current?.(token)
  }, [path, routeKey, token, userId, teamId, organizationId, sessionMode, sections])
  return readNativeShellInfo()?.channelPanels === 1 && room.test(path) && !path.includes('/replies/')
    ? <Suspense fallback={null}>
        <NativeConversationSections key={path} path={path} publish={setSections} />
      </Suspense> : null
}
