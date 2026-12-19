import { requireOptionalNativeModule } from 'expo-modules-core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler, Platform } from 'react-native'
import { ANDROID_PAGE_HANDOFF_MS } from '@nessie/screen-bar'
import type { NativeChatAction } from '../../modules/nessie-chat'
import { ADMIN_URL } from '../app-variant'
import { returningSection } from './android-pages'

type Transport = {
  restoreLaunch(origin: string, admin: string): Promise<{ scope: string[]; rejected: boolean }>
  openLaunch(address: string, section: string): string
  endLaunch(): void
}
type Page = { owner: string; address: string }
export type AndroidHandoff = {
  scope: string[]
  path: string
  action?: NativeChatAction
}
const transport = Platform.OS === 'android' ? requireOptionalNativeModule<Transport>('NessieAndroidChat') : null

/** Serialize cookie rotation with WebView construction. Only native owner IDs and scope IDs leave Kotlin. */
export function useAndroidStart(input: {
  enabled: boolean
  origin?: string
  push: string | null
  tablet: boolean
  covered: boolean
  acknowledge: (address: string) => boolean
  handoff: (pending?: AndroidHandoff) => void
  rejected: () => void
  wake: () => void
}) {
  const [rotating, setRotating] = useState(false)
  const [page, setPage] = useState<Page>()
  const [painted, setPainted] = useState<string>()
  const latest = useRef(input)
  latest.current = input
  const history = useRef<string[]>([])
  const pending = useRef<string | undefined>(undefined)
  const scope = useRef<string[]>([])
  const current = useRef<Page | undefined>(undefined)
  const started = useRef(false)

  const hosted = useCallback((path: string, action?: NativeChatAction) => {
    const { handoff, wake, push } = latest.current
    if (!push && scope.current.length) handoff({ path, action, scope: scope.current })
    current.current = undefined
    setPage(undefined)
    wake()
  }, [])

  const open = useCallback((address: string, back = false) => {
    const config = latest.current
    if (!config.enabled) return
    if (!scope.current.length) { pending.current = address; return }
    const section = returningSection(address, config.tablet)
    const owner = section && transport?.openLaunch(address, section)
    if (!owner) { hosted(address); return }
    const stack = history.current
    const at = stack.lastIndexOf(address)
    if (back || at >= 0) stack.splice(Math.max(0, at))
    stack.push(address)
    if (stack.length > 40) stack.splice(1, 1)
    current.current = { owner, address }
    setPage(current.current)
  }, [hosted])

  const begin = useCallback(() => {
    const { enabled, origin, wake } = latest.current
    if (!enabled || !origin || !transport?.restoreLaunch) { wake(); return }
    if (started.current) return
    started.current = true
    setRotating(true)
    void transport.restoreLaunch(origin, new URL(ADMIN_URL).origin).then(({ scope: identity, rejected }) => {
      const config = latest.current
      if (!config.enabled) { transport.endLaunch(); return }
      if (rejected) { config.rejected(); config.wake(); return }
      if (identity.length !== 3 || !identity.every(Boolean)) { config.wake(); return }
      scope.current = identity
      const target = config.push ?? pending.current ?? '/channels'
      history.current = target === '/channels' ? [] : ['/channels']
      open(target)
    }).catch(wake).finally(() => setRotating(false))
  }, [open])

  const back = useCallback(() => {
    const previous = history.current.at(-2)
    if (!current.current || !previous || latest.current.covered) return false
    open(previous, true)
    return true
  }, [open])

  useEffect(() => {
    if (!input.enabled) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', back)
    return () => {
      subscription.remove()
      current.current = undefined
      transport?.endLaunch?.()
    }
  }, [back, input.enabled])

  useEffect(() => {
    if (!input.enabled || !input.push || !page || page.address === input.push) return
    open(input.push)
  }, [input.enabled, input.push, open, page])

  useEffect(() => {
    if (!input.enabled || !page || painted === page.owner) return
    const timeout = setTimeout(() => hosted(page.address), ANDROID_PAGE_HANDOFF_MS)
    return () => clearTimeout(timeout)
  }, [hosted, input.enabled, page, painted])

  const receive = (event: NativeChatAction) => {
    const config = latest.current
    const route = current.current
    if (!config.enabled || !route || route.owner !== event.owner) return
    if (event.id === 'ready') {
      setPainted(route.owner)
      config.acknowledge(route.address)
    } else if (event.id === 'renew') hosted(route.address)
    else if (event.id === 'present-web') hosted(route.address, event)
    else if (!config.covered && painted === route.owner) {
      if (event.id === 'navigate') open(event.value)
      else if (event.id === 'back' || event.id === 'close') back()
      else if (!['status-ink', 'creation-available', 'membership-changed'].includes(event.id)) {
        hosted(route.address, event)
      }
    }
  }
  const visible = input.enabled && !!page && page.owner === painted && !input.covered
  // Keep the same touch target above the live page while the directory and translations load.
  const showCache = !input.enabled || (!painted && (!page || page.address === '/channels'))
  return { begin, rotating, open, receive, page: input.enabled ? page : undefined, visible, showCache }
}
