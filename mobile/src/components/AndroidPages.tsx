import { useEffect, useState } from 'react'
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core'
import { BackHandler, Platform, StyleSheet, useWindowDimensions } from 'react-native'
import type { NativeChatAction, NativeChatViewProps } from '../../modules/nessie-chat'
import { type AndroidAdmissions, androidPageColumns } from '../lib/android-pages'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { nativeChatApiOrigin } from '../lib/native-chat-origin'
import { runPageConsent } from '../lib/android-consent'

type Pages = {
  version: number
  returning(origin: string): boolean
  remember(origin: string, signedIn: boolean): void
  readAppearance?(origin: string, key: string): string | null
  saveAppearance?(origin: string, key: string, value: string): void
  consumePageBack?(owner: string): boolean
  cancelLaunch(): void
  retireScope(generation: string): void
  finishConsent(owner: string, state: string, kind: string, url: string): void
  /** The Nessie Family screens this build draws (android/.../family/FamilyRoute.kt). */
  familySections?: string[]
}
const pages = Platform.OS === 'android' && (APP_VARIANT.id === 'nessie' || APP_VARIANT.id === 'family')
  ? requireOptionalNativeModule<Pages>('NessieAndroidPages') : null
export const androidFamilySections: unknown = pages?.familySections
const origin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
export const hasAndroidPages = Boolean(origin && pages?.version === 2)
export const returningToAndroid = () => Boolean(hasAndroidPages && origin && pages?.returning(origin))
export const readAndroidAppearance = (key: 'theme' | 'tabs') =>
  hasAndroidPages && origin ? pages?.readAppearance?.(origin, key) : null
export function saveAndroidAppearance(key: 'theme' | 'tabs', json: string) {
  if (hasAndroidPages && origin) pages?.saveAppearance?.(origin, key, json)
}
export const cancelAndroidLaunch = () => { if (hasAndroidPages) pages?.cancelLaunch() }
export const retireAndroidScope = (generation: string) => { if (hasAndroidPages) pages?.retireScope(generation) }
export function rememberAndroidLaunch(signedIn: boolean) {
  if (hasAndroidPages && origin) pages?.remember(origin, signedIn)
}

let PagesView: ReturnType<typeof requireNativeViewManager<NativeChatViewProps>> | undefined

/** The grant stays in the native transport. A launch menu has no owner and can't make requests. */
export function AndroidPage(props: NativeChatViewProps) {
  const Surface = PagesView ??= requireNativeViewManager<NativeChatViewProps>('NessieAndroidPages')
  const { owner, presented } = props
  useEffect(() => {
    if (!presented || !owner || !pages?.consumePageBack) return undefined
    // A presented page registers after the shell route handler. React Native
    // asks the most recent listener first and continues only if it declines.
    const listener = BackHandler.addEventListener('hardwareBackPress', () => pages.consumePageBack?.(owner) ?? false)
    return () => listener.remove()
  }, [owner, presented])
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
export function AndroidPageLayers({
  page, palette, tablet, listRight, columns, hidden, covered, painted, admissions, send, onReady,
}: {
  page?: Parameters<AndroidAdmissions['admits']>[0]
  palette: Record<string, string>
  tablet: boolean
  listRight?: number
  columns: Column[]
  hidden: boolean
  covered: boolean
  painted: string | null
  admissions: AndroidAdmissions
  send: NativeChatViewProps['onAction']
  onReady: (event: NativeChatAction) => void
}) {
  const { width } = useWindowDimensions()
  const [percent, setPercent] = useState<number>()
  const current = columns.filter(column => admissions.matches(column))
  const list = tablet ? current.find(column => column.kind === 'menu') : undefined
  const displayed = !hidden && admissions.presented(page, painted)
  const visible = displayed && !covered
  const { menuWidth: left, channelsWidth } = androidPageColumns(
    page?.path, tablet ? width : 0, listRight, list?.bounds, percent,
  )
  const regions = page ? (displayed && left && list ? [list] : []) : current
  return <>
    {!hidden && regions.map(column => {
      const owner = column.kind + '/' + column.owner
      const bounds = page ? { left: 0, top: 0, bottom: Number(palette.clearance) || 0, width: left } : column.bounds
      return <AndroidPage key={owner} owner={owner} column={column.json}
        palette={page && left ? { ...palette, sidebarPercent: String(Math.round(100 * left / width)),
          sidebarMinimum: String(Math.ceil(28000 / width)) } : palette}
        style={{ position: 'absolute', ...bounds }} pointerEvents={covered ? 'none' : 'auto'}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'} onAction={({ nativeEvent }) => {
          if (covered || nativeEvent.owner !== owner || !admissions.matches(column)) return
          if (nativeEvent.id === 'resize-sidebar' && page && column === list) {
            const next = Number(nativeEvent.value)
            if (Number.isInteger(next) && next >= 1 && next <= 40) setPercent(next)
            return
          }
          send({ nativeEvent })
        }} />
    })}
    {page && <AndroidPage key={page.owner} owner={page.owner} presented={visible}
      palette={{ ...palette, channelsWidth: String(channelsWidth), besideList: String(left > 0) }}
      style={[StyleSheet.absoluteFill, { left, opacity: displayed ? 1 : 0 }]}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!visible} pointerEvents={visible ? 'auto' : 'none'} onAction={event => {
        if (event.nativeEvent.owner !== page.owner || !admissions.admits(page)) return
        if (event.nativeEvent.id === 'ready') onReady(event.nativeEvent)
        // Credential renewal and fallback belong to the admitted session even behind a sheet.
        else if (visible || ['present-web', 'renew', 'defer-push'].includes(event.nativeEvent.id)) send(event)
      }} />}
  </>
}
