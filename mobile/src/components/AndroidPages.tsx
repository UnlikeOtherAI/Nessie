import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core'
import { Platform, StyleSheet } from 'react-native'
import type { NativeChatAction, NativeChatViewProps } from '../../modules/nessie-chat'
import type { AndroidAdmissions } from '../lib/android-pages'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { nativeChatApiOrigin } from '../lib/native-chat-origin'
import { runPageConsent } from '../lib/android-consent'

type Pages = {
  version: number
  returning(origin: string): boolean
  remember(origin: string, signedIn: boolean): void
  cancelLaunch(): void
  retireScope(generation: string): void
  finishConsent(owner: string, state: string, kind: string, url: string): void
}
const pages = Platform.OS === 'android' && APP_VARIANT.id === 'nessie'
  ? requireOptionalNativeModule<Pages>('NessieAndroidPages') : null
const origin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
export const hasAndroidPages = Boolean(origin && pages?.version === 2)
export const returningToAndroid = () => Boolean(hasAndroidPages && origin && pages?.returning(origin))
export const cancelAndroidLaunch = () => { if (hasAndroidPages) pages?.cancelLaunch() }
export const retireAndroidScope = (generation: string) => { if (hasAndroidPages) pages?.retireScope(generation) }
export function rememberAndroidLaunch(signedIn: boolean) {
  if (hasAndroidPages && origin) pages?.remember(origin, signedIn)
}

let PagesView: ReturnType<typeof requireNativeViewManager<NativeChatViewProps>> | undefined

/** The grant stays in the native transport. A launch menu has no owner and can't make requests. */
export function AndroidPage(props: NativeChatViewProps) {
  const Surface = PagesView ??= requireNativeViewManager<NativeChatViewProps>('NessieAndroidPages')
  return <Surface style={StyleSheet.absoluteFill} {...props} onAction={event => {
    const { owner, id, value } = event.nativeEvent
    if (id !== 'connector-consent') return props.onAction(event)
    if (owner !== props.owner || !hasAndroidPages) return
    void runPageConsent(value, APP_VARIANT.id === 'family' ? 'family' : 'nessie', (state, result) => {
      pages?.finishConsent(owner, state, result.kind, result.callbackUrl)
    })
  }} />
}

type Column = {
  owner: string; kind: 'menu' | 'panel'; generation?: string; routeKey?: string
  revision: number; json: string; bounds: { left: number; top: number; width: number; height: number }
}

/** The hosted list keeps its command handlers. Its native sibling draws only the current revision. */
export function AndroidPageLayers({ page, palette, tablet, columns, hidden, painted, admissions, send, onReady }: {
  page?: Parameters<AndroidAdmissions['admits']>[0]
  palette: Record<string, string>
  tablet: boolean
  columns: Column[]
  hidden: boolean
  painted: string | null
  admissions: AndroidAdmissions
  send: NativeChatViewProps['onAction']
  onReady: (event: NativeChatAction) => void
}) {
  const current = columns.filter(column => admissions.matches(column))
  const list = tablet ? current.find(column => column.kind === 'menu' && column.bounds.left < 2) : undefined
  const visible = !hidden && page?.owner === painted
  const left = list ? list.bounds.left + list.bounds.width : 0
  const regions = page ? (list ? [list] : []) : current
  return <>
    {!hidden && regions.map(column => {
      const owner = column.kind + '/' + column.owner
      return <AndroidPage key={owner} owner={owner} column={column.json} palette={palette}
        style={{ position: 'absolute', ...column.bounds }} onAction={({ nativeEvent }) => {
          if (nativeEvent.owner === owner && admissions.matches(column)) send({ nativeEvent })
        }} />
    })}
    {page && <AndroidPage key={page.owner} owner={page.owner} palette={palette} presented={visible}
      style={[StyleSheet.absoluteFill, { left, opacity: visible ? 1 : 0 }]}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!visible} pointerEvents={visible ? 'auto' : 'none'} onAction={event => {
        if (event.nativeEvent.owner !== page.owner || !admissions.admits(page)) return
        if (event.nativeEvent.id === 'ready') onReady(event.nativeEvent)
        else if (event.nativeEvent.id === 'present-web') send(event)
        else if (visible) send(event)
      }} />}
  </>
}
