import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { BackHandler, Keyboard, Platform, StyleSheet, View } from 'react-native'
import { ScreenStack, ScreenStackItem } from 'react-native-screens'
import { admitChatPage, type ChatPage } from '../../../src/lib/native-chat-stack'
import type { NativeChatViewProps } from '../index'
import { AndroidChannelPanel, AndroidMenuColumn } from './Menu'
import { ChatForeground, useChatForeground } from './foreground'
import { roomLocation } from './conversation-sections'
import { canonicalizeInboxAddress, parseInboxRoute, stripAddressQuery } from './mail/mailRoutes'
import { AndroidWorkspace } from './Workspace'
import { AndroidPage, hasAndroidPages } from '../../../src/components/AndroidPages'
import { isAndroidPage } from '../../../src/lib/android-pages'
import { chatRevision, getChatSession, subscribeChat, type ChatSession } from './session'

type Destination = {
  key: string; kind: 'chat' | 'menu' | 'web'; address: string; parent: string | null
  owner?: string; menuOwner?: string; generation: string; menu?: unknown; header: number
  bounds?: { top: number; left: number; height: number; width: number }
}
type Page = ChatPage<ChatSession>

function useAndroidKeyboardOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false))
    return () => { show.remove(); hide.remove() }
  }, [])
  return open
}

function PageContent({
  api, palette, onAction, address,
}: Pick<NativeChatViewProps, 'palette' | 'onAction'> & { api: ChatSession; address?: string }) {
  const sender = useRef(onAction)
  useLayoutEffect(() => { sender.current = onAction }, [onAction])
  const initialAddress = canonicalizeInboxAddress(address ?? api.path)
  const [addressStack, setAddressStack] = useState<string[]>(() => [initialAddress])
  const stackRef = useRef(addressStack)
  stackRef.current = addressStack

  useLayoutEffect(() => {
    setAddressStack([initialAddress])
  }, [initialAddress])

  const foreground = useChatForeground()
  useLayoutEffect(() => {
    if (foreground && getChatSession(api.owner) === api) api.moveArrival.enter(api.owner, initialAddress)
  }, [api, foreground, initialAddress])
  useEffect(() => {
    if (!foreground || addressStack.length <= 1) return undefined
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setAddressStack(prev => (prev.length > 1 ? prev.slice(0, -1) : prev))
      return true
    })
    return () => sub.remove()
  }, [addressStack.length, foreground])

  const action = useCallback((id: string, value = '') => {
    if (id === 'navigate' && value && !(hasAndroidPages && isAndroidPage(value)) && parseInboxRoute(value)) {
      const next = canonicalizeInboxAddress(value)
      setAddressStack(prev => {
        const top = prev[prev.length - 1]
        if (top === next) return prev
        if (top && stripAddressQuery(top) === stripAddressQuery(next)) {
          return [...prev.slice(0, -1), next]
        }
        return [...prev, next]
      })
      return
    }
    if (id === 'back' && stackRef.current.length > 1) {
      setAddressStack(prev => (prev.length > 1 ? prev.slice(0, -1) : prev))
      return
    }
    sender.current({ nativeEvent: { owner: api.owner, id, value } })
  }, [api.owner])

  useLayoutEffect(() => {
    api.authorizationFailed = () => action('renew')
    return () => { api.authorizationFailed = undefined }
  }, [api, action])

  const currentAddress = addressStack.length === 1 && roomLocation(initialAddress)
    ? initialAddress : addressStack.at(-1) ?? initialAddress
  if (hasAndroidPages && isAndroidPage(api.path) && addressStack.length === 1) {
    return <AndroidPage owner={api.owner} palette={palette} onAction={onAction} key={api.owner} />
  }
  return <AndroidWorkspace api={api} palette={palette} action={action} address={currentAddress} />
}

function Navigation({ navigation, palette, onAction, pointerEvents }: NativeChatViewProps) {
  const route = useMemo<Destination | null>(() => navigation ? JSON.parse(navigation) : null, [navigation])
  const revision = useSyncExternalStore(subscribeChat, chatRevision)
  const keyboardOpen = useAndroidKeyboardOpen()
  const effectiveClearance = keyboardOpen ? 0 : Math.max(0, Number(palette.clearance) || 0)
  const menuPalette = useMemo(
    () => ({ ...palette, clearance: String(effectiveClearance) }),
    [effectiveClearance, palette],
  )
  const innerPalette = useMemo(() => ({ ...palette, clearance: '0' }), [palette])
  const [menu, setMenu] = useState<Destination | null>(null)
  const [pages, setPages] = useState<Page[]>([])
  // Wait for the granted destination or the acknowledged menu model. The outgoing
  // Fragment stays on screen during the document/route handshake.
  useLayoutEffect(() => {
    if (!route || route.kind === 'web') { setMenu(null); setPages(prev => prev.length ? [] : prev); return }
    if (route.kind === 'menu') {
      if (route.menu && route.menuOwner && route.bounds) { setMenu(route); setPages(prev => prev.length ? [] : prev) }
      return
    }
    const api = getChatSession(route.owner ?? '')
    if (!api || api.generation !== route.generation) return
    if (stripAddressQuery(canonicalizeInboxAddress(api.path))
      !== stripAddressQuery(canonicalizeInboxAddress(route.address))) return
    setPages(prev => {
      const next = admitChatPage(prev, route, api)
      const top = next.at(-1)
      // A retained Fragment's key can survive a query change. Use the admitted room's new address.
      return top && roomLocation(route.address) && top.address !== route.address
        ? [...next.slice(0, -1), { ...top, address: route.address }] : next
    })
  }, [route, revision])
  const rect = menu?.bounds
  return <ScreenStack style={styles.fill}>
    <ScreenStackItem screenId="menu" activityState={2} headerConfig={{ hidden: true }}
      style={StyleSheet.absoluteFill} contentStyle={{ backgroundColor: palette.list }}>
      {menu?.menu && rect ? <View style={{ position: 'absolute', ...rect, top: menu.header + rect.top }}>
        <AndroidMenuColumn key={menu.menuOwner} snapshot={JSON.stringify(menu.menu)} palette={menuPalette}
          action={(id, value = '', columnRevision) => onAction({ nativeEvent: {
            id, value, owner: 'menu/' + menu.menuOwner, columnRevision,
          } })} />
      </View> : null}
    </ScreenStackItem>
    {pages.map(({ key, address, api }, index) => <ScreenStackItem key={key} screenId={key}
      activityState={2} headerConfig={{ hidden: true }}
      nativeBackButtonDismissalEnabled={false} stackAnimation="default" style={StyleSheet.absoluteFill}
      contentStyle={{ backgroundColor: palette.list }}>
      <View style={[styles.fill, { paddingBottom: effectiveClearance }]}>
        <ChatForeground.Provider value={index === pages.length - 1 && pointerEvents !== 'none'
          && route?.owner === api.owner && route?.generation === api.generation && getChatSession(api.owner) === api}>
          <PageContent api={api} palette={innerPalette} onAction={onAction} address={address} />
        </ChatForeground.Provider>
      </View>
    </ScreenStackItem>)}
  </ScreenStack>
}

export function AndroidChatScreen(props: NativeChatViewProps) {
  const { owner, column, panel, palette, onAction, navigation, ...host } = props
  useSyncExternalStore(subscribeChat, chatRevision)
  const keyboardOpen = useAndroidKeyboardOpen()
  const effectiveClearance = keyboardOpen ? 0 : Math.max(0, Number(palette.clearance) || 0)
  const innerPalette = useMemo(() => ({ ...palette, clearance: '0' }), [palette])
  const api = getChatSession(owner)
  const entry = column || panel
  const Component = column ? AndroidMenuColumn : AndroidChannelPanel
  return <View {...host} collapsable={false}>
    {owner === 'navigation' ? <Navigation {...props} navigation={navigation} />
      : entry ? <Component snapshot={entry} palette={palette}
        action={(id, value = '', columnRevision) => onAction({ nativeEvent: { owner, id, value, columnRevision } })} />
        : api ? (
          <View style={[styles.fill, { paddingBottom: effectiveClearance }]}>
            <ChatForeground.Provider value={props.pointerEvents !== 'none'}>
              <PageContent api={api} palette={innerPalette} onAction={onAction} />
            </ChatForeground.Provider>
          </View>
        ) : null}
  </View>
}
const styles = StyleSheet.create({ fill: { flex: 1 } })
