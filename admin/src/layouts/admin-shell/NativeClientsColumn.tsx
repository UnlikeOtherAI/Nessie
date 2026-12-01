import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NativePhoneChat } from './NativePhoneChat'
import { Skeleton } from '../../components/primitives/Skeleton'
import { useLocation } from 'react-router-dom'
import { catalogueFrame, observeDocument } from '../../components/shared/interface/useNativeCatalogue'
import { subscribeNativeChromeSuspended } from '../../navigation/full-bleed-layers'
import { useTeamContentContext } from '../../providers/useTeamContentContext'

/** SwiftUI takes the visible page body. Web dialogs and the pinned sidebar keep their own area. */
export function NativeClientsColumn({ onDenied, viewKey }: { onDenied: () => void; viewKey: string }) {
  const [mounted, setMounted] = useState(false)
  const fallback = useRef(onDenied)
  useLayoutEffect(() => { fallback.current = onDenied })
  useEffect(() => {
    if (mounted) return
    const timer = window.setTimeout(() => fallback.current(), 8000)
    return () => window.clearTimeout(timer)
  }, [mounted])
  const root = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const scope = useTeamContentContext()
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    let frame = 0
    let signature: string | undefined
    const send = (bounds: ReturnType<typeof catalogueFrame>) => {
      const target = window as Window & {
        __nessieNativeChatEpoch?: number
        ReactNativeWebView?: { postMessage(s: string): void }
      }
      const epoch = target.__nessieNativeChatEpoch
      if (!epoch || !scope.key || scope.signal.aborted) return
      const message = JSON.stringify({ type: 'nessie:chat-preview', epoch, clientsColumn: { key: viewKey,
        generation: scope.generation, bounds } })
      if (message !== signature) target.ReactNativeWebView?.postMessage(message)
      signature = message
    }
    const publish = () => send(catalogueFrame(element))
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; publish() })
    }
    const stop = observeDocument(schedule)
    const unsuspend = subscribeNativeChromeSuspended(suspended => suspended ? send(null) : schedule())
    const resize = new ResizeObserver(schedule)
    resize.observe(element)
    window.addEventListener('nessie:native-chat-ready', publish)
    window.addEventListener('transitionend', schedule, true)
    publish()
    return () => {
      stop(); unsuspend(); resize.disconnect(); cancelAnimationFrame(frame)
      window.removeEventListener('nessie:native-chat-ready', publish)
      window.removeEventListener('transitionend', schedule, true)
      send(null)
    }
  }, [viewKey, scope])
  return <div className="h-full w-full" ref={root}>
    <NativePhoneChat path={location.pathname} clientsKey={viewKey}
      onDenied={onDenied} onMounted={() => setMounted(true)} />
    {!mounted && <Skeleton variant="detail" />}
  </div>
}
