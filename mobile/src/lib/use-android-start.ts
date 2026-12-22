import { requireOptionalNativeModule } from 'expo-modules-core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler, Platform } from 'react-native'
import { ANDROID_PAGE_HANDOFF_MS, isComposeSheet } from '@nessie/screen-bar'
import type { NativeChatAction } from '../../modules/nessie-chat'
import { ADMIN_URL } from '../app-variant'
import { androidMountTimedOut, recordNativeDestination, returningCreation, returningSection } from './android-pages'

type Transport = {
  restoreLaunch(origin: string, admin: string): Promise<{ scope: string[]; rejected: boolean }>
  renewLaunch(owner: string, revision: string): Promise<'renewed' | 'stale' | 'rejected' | 'restricted' | 'unavailable'>
  openLaunch(address: string, section: string): string
  dismissLaunchSheet(child: string, parent: string): boolean
  endLaunch(): void
}
type Entry = { owner: string; address: string }
type Page = Entry & { parent?: Entry }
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
  const [editingOwner, setEditingOwner] = useState<string>()
  const [pendingTarget, setPendingTarget] = useState<string>()
  const latest = useRef(input)
  latest.current = input
  const history = useRef<string[]>([])
  const pending = useRef<string | undefined>(undefined)
  const scope = useRef<string[]>([])
  const current = useRef<Page | undefined>(undefined)
  const mountedDirectory = useRef<string | undefined>(undefined)
  const started = useRef(false)
  const renewing = useRef(false)
  const pendingRenewal = useRef<NativeChatAction | undefined>(undefined)

  const hosted = useCallback((path: string, action?: NativeChatAction) => {
    const { handoff, wake, push } = latest.current
    if (!push && scope.current.length) handoff({ path, action, scope: scope.current })
    pending.current = undefined
    setPendingTarget(undefined)
    current.current = undefined
    setPage(undefined)
    wake()
  }, [])

  const open = useCallback((address: string) => {
    const config = latest.current
    if (!config.enabled) return
    if (!scope.current.length) {
      pending.current = address
      setPendingTarget(address)
      return
    }
    const section = returningSection(address, config.tablet)
    const owner = section && transport?.openLaunch(address, section)
    if (!owner) { hosted(address); return }
    pending.current = undefined
    setPendingTarget(undefined)
    const previous = current.current
    const parent = isComposeSheet(address) && previous
      ? previous.parent ?? (isComposeSheet(previous.address) ? undefined : previous)
      : undefined
    if (!parent) recordNativeDestination(history.current, address)
    current.current = { owner, address, parent }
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
    const active = current.current
    if (!active || latest.current.covered) return false
    if (active.parent) {
      if (transport?.dismissLaunchSheet(active.owner, active.parent.owner)) {
        current.current = active.parent
        setPage(active.parent)
        setPainted(active.parent.owner)
      } else open(active.parent.address)
      return true
    }
    if (!previous) return false
    open(previous)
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
    if (!input.enabled || !input.push || !page) return
    if (page.address === input.push) {
      if (painted === page.owner) latest.current.acknowledge(page.address)
      return
    }
    // Keep the notification pending while a creation draft is open.
    if (isComposeSheet(page.address) || page.owner === editingOwner) return
    open(input.push)
  }, [editingOwner, input.enabled, input.push, open, page, painted])

  useEffect(() => {
    if (!input.enabled || !page || rotating || painted === page.owner) return
    const timeout = setTimeout(() => {
      if (latest.current.enabled && androidMountTimedOut(page, current.current?.owner, mountedDirectory.current)) {
        hosted(page.address)
      }
    }, ANDROID_PAGE_HANDOFF_MS)
    return () => clearTimeout(timeout)
  }, [hosted, input.enabled, page, painted, rotating])

  const renew = async (event: NativeChatAction) => {
    if (renewing.current) {
      pendingRenewal.current = event
      return
    }
    const active = current.current
    if (!active) return
    if (!transport?.renewLaunch) {
      hosted(active.address)
      return
    }
    renewing.current = true
    setRotating(true)
    try {
      // A sheet can close while its 401 is queued. If that owner was already
      // retired, service the retained parent's request instead. Kotlin checks
      // the revision again so two refusals rotate a shared cookie only once.
      let request: NativeChatAction | undefined = event
      while (request) {
        pendingRenewal.current = undefined
        const result = await transport.renewLaunch(request.owner, request.value)
        const config = latest.current
        if (!config.enabled || !current.current) return
        if (result === 'rejected' || result === 'restricted') {
          config.rejected()
          config.wake()
          return
        }
        if (result === 'unavailable') {
          hosted(current.current.address)
          return
        }
        request = pendingRenewal.current
      }
    } catch {
      if (latest.current.enabled && current.current) hosted(current.current.address)
    } finally {
      pendingRenewal.current = undefined
      renewing.current = false
      setRotating(false)
    }
  }

  const receive = (event: NativeChatAction) => {
    const config = latest.current
    const route = current.current
    if (!config.enabled || !route) return
    if (event.id === 'renew' && (route.owner === event.owner || route.parent?.owner === event.owner)) {
      void renew(event)
      return
    }
    if (route.owner !== event.owner) return
    if (event.id === 'directory-mounted') {
      if (route.address === '/channels') mountedDirectory.current = route.owner
    } else if (event.id === 'defer-push') {
      setEditingOwner(event.value === 'true' ? route.owner : undefined)
    } else if (event.id === 'ready') {
      setPainted(route.owner)
      config.acknowledge(route.address)
    } else if (event.id === 'present-web') hosted(route.address, event)
    else if (!config.covered && painted === route.owner) {
      const creation = event.id === 'create' ? returningCreation(event.value) : undefined
      if (event.id === 'account') open('/account-menu')
      else if (creation) open(creation)
      else if (event.id === 'navigate') {
        if (route.address === '/channels/new') history.current.pop()
        open(event.value)
      } else if (event.id === 'confirm' && route.address.startsWith('/compose/clients-list?')) {
        // A successful deletion invalidates the list the person was viewing.
        const parent = route.parent?.address
        const removed = new URLSearchParams(route.address.split('?')[1]).get('delete')
        const selected = new URLSearchParams(parent?.split('?')[1]).get('list')
        if (removed && selected === removed) history.current.pop()
        open(removed && selected === removed ? '/comms/customers?view=people' : parent ?? '/comms/customers')
      } else if (event.id === 'back' || event.id === 'close') back()
      else if (!['status-ink', 'creation-available', 'membership-changed', 'accounts'].includes(event.id)) {
        hosted(route.address === '/account-menu' ? '/channels' : route.address, event)
      }
    }
  }
  const visible = input.enabled && !!page && page.owner === painted && !input.covered
  const targetAddress = page?.address ?? pendingTarget
  // Keep the same touch target above the live page while the directory and translations load,
  // unless the user already switched to another tab.
  const showCache = !input.enabled || (!painted && (!targetAddress || targetAddress === '/channels'))
  return {
    begin, rotating, open, receive, page: input.enabled ? page : undefined,
    pendingTarget: input.enabled ? pendingTarget : undefined, visible, showCache,
  }
}
