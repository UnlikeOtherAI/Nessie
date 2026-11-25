import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { StyleSheet, View } from 'react-native'
import { ScreenStack, ScreenStackItem } from 'react-native-screens'
import { admitChatPage, type ChatPage } from '../../../src/lib/native-chat-stack'
import type { NativeChatViewProps } from '../index'
import { AndroidChannelPanel, AndroidMenuColumn } from './Menu'
import { ChatForeground } from './foreground'
import { AndroidWorkspace } from './Workspace'
import { chatRevision, getChatSession, subscribeChat, type ChatSession } from './session'

type Destination = {
  key: string; kind: 'chat' | 'menu' | 'web'; address: string; parent: string | null
  owner?: string; menuOwner?: string; generation: string; menu?: unknown; header: number
  bounds?: { top: number; left: number; height: number; width: number }
}
type Page = ChatPage<ChatSession>

function PageContent({ api, palette, onAction }: Pick<NativeChatViewProps, 'palette' | 'onAction'> & { api: ChatSession }) {
  const sender = useRef(onAction)
  useLayoutEffect(() => { sender.current = onAction }, [onAction])
  const action = useMemo(() => (id: string, value = '') => {
    sender.current({ nativeEvent: { owner: api.owner, id, value } })
  }, [api.owner])
  useLayoutEffect(() => {
    api.authorizationFailed = () => action('renew')
    return () => { api.authorizationFailed = undefined }
  }, [api, action])
  return <AndroidWorkspace api={api} palette={palette} action={action} />
}

function Navigation({ navigation, palette, onAction, pointerEvents }: NativeChatViewProps) {
  const route = useMemo<Destination | null>(() => navigation ? JSON.parse(navigation) : null, [navigation])
  const revision = useSyncExternalStore(subscribeChat, chatRevision)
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
    if (!api || api.generation !== route.generation || api.path !== route.address) return
    setPages(prev => admitChatPage(prev, route, api))
  }, [route, revision])
  const rect = menu?.bounds
  return <ScreenStack style={styles.fill}>
    <ScreenStackItem screenId="menu" activityState={2} headerConfig={{ hidden: true }}
      style={StyleSheet.absoluteFill} contentStyle={{ backgroundColor: palette.list }}>
      {menu?.menu && rect ? <View style={{ position: 'absolute', ...rect, top: menu.header + rect.top }}>
        <AndroidMenuColumn key={menu.menuOwner} snapshot={JSON.stringify(menu.menu)} palette={palette}
          action={(id, value = '', columnRevision) => onAction({ nativeEvent: {
            id, value, owner: 'menu/' + menu.menuOwner, columnRevision,
          } })} />
      </View> : null}
    </ScreenStackItem>
    {pages.map(({ key, api }, index) => <ScreenStackItem key={key} screenId={key}
      activityState={2} headerConfig={{ hidden: true }}
      nativeBackButtonDismissalEnabled={false} stackAnimation="default" style={StyleSheet.absoluteFill}
      contentStyle={{ backgroundColor: palette.list }}>
      <View style={[styles.fill, { paddingBottom: Number(palette.clearance) || 0 }]}>
        <ChatForeground.Provider value={index === pages.length - 1 && pointerEvents !== 'none'
          && route?.owner === api.owner}>
          <PageContent api={api} palette={palette} onAction={onAction} />
        </ChatForeground.Provider>
      </View>
    </ScreenStackItem>)}
  </ScreenStack>
}

export function AndroidChatScreen(props: NativeChatViewProps) {
  const { owner, column, panel, palette, onAction, navigation, ...host } = props
  useSyncExternalStore(subscribeChat, chatRevision)
  const api = getChatSession(owner)
  const entry = column || panel
  const Component = column ? AndroidMenuColumn : AndroidChannelPanel
  return <View {...host} collapsable={false}>
    {owner === 'navigation' ? <Navigation {...props} navigation={navigation} />
      : entry ? <Component snapshot={entry} palette={palette}
        action={(id, value = '', columnRevision) => onAction({ nativeEvent: { owner, id, value, columnRevision } })} />
        : api ? <PageContent api={api} palette={palette} onAction={onAction} /> : null}
  </View>
}
const styles = StyleSheet.create({ fill: { flex: 1 } })
