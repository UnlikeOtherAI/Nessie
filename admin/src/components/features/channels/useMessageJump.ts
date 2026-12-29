import { virtualTranscriptFor } from '../../../lib/virtual-transcript'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { notifyMutationError } from '../../../providers/ToastProvider'
import { useConsumedIntent } from '../../../navigation/intent'
import { useReducedMotion } from '../../../navigation/reduced-motion'
import type { OlderContentLoader } from '../../../hooks/useStickToBottom'

type MessageJumpInput = {
  container: HTMLElement | null
  enabled: boolean
  loaded: boolean
  messages: readonly { id: string; deletedAt?: string | null }[]
  history: OlderContentLoader
  releasePin: () => void
  scopeKey: string
}

/** One arrival path for bell alerts, push links and channel search. */
export const useMessageJump = ({
  container, enabled, loaded, messages, history, releasePin, scopeKey,
}: MessageJumpInput) => {
  const location = useLocation()
  const { t } = useTranslation('channels')
  const reducedMotion = useReducedMotion()
  const intent = useConsumedIntent('messageId', { enabled })
  const [request, setRequest] = useState<{ id: string; serial: number; scope: string } | null>(null)
  const serial = useRef(0)
  const consumedIntent = useRef(0)
  const consumedAddress = useRef('')
  const completed = useRef(0)
  const attemptedPage = useRef('')
  const [failedPage, setFailedPage] = useState('')
  const [selected, setSelected] = useState<{ element: HTMLElement; serial: number } | null>(null)
  const stateId = (location.state as { highlightMessageId?: unknown } | null)?.highlightMessageId
  const addressId = new URLSearchParams(location.search).get('message')
    ?? (typeof stateId === 'string' ? stateId : null)
  // A copied link is part of the address. A one-shot alert is stripped by
  // navigation, so removing its messageId must not interrupt the lookup.
  const scope = JSON.stringify([scopeKey, location.pathname, addressId])
  const jumpToMessage = useCallback((id: string) => {
    setRequest({ id, serial: ++serial.current, scope })
  }, [scope])

  useLayoutEffect(() => {
    // A covered feed can remain mounted. Discard its pending pagination and
    // highlight so Back cannot revive them in a later visit.
    setRequest(current => enabled && current?.scope === scope ? current : null)
    const freshIntent = intent.serial !== consumedIntent.current
    consumedIntent.current = intent.serial
    if (!enabled) return
    const address = addressId ? `${location.key}:${scope}` : ''
    if (addressId && address !== consumedAddress.current) jumpToMessage(addressId)
    else if (!addressId && freshIntent && intent.value) jumpToMessage(intent.value)
    consumedAddress.current = address
  }, [addressId, enabled, intent.serial, intent.value, jumpToMessage, location.key, scope])

  const active = enabled && request?.scope === scope ? request : null
  const revealMessageId = active?.id ?? null
  const { hasMore, isLoading, loadMore, pageCount } = history

  useEffect(() => {
    if (!active || !loaded || !container || completed.current === active.serial) return
    releasePin()
    const message = messages.find((entry) => entry.id === active.id)
    const pageAttempt = `${active.scope}:${active.serial}:${pageCount}`
    const attemptFailed = failedPage === pageAttempt
    if (message?.deletedAt || (!message && !isLoading && (attemptFailed || !hasMore))) {
      completed.current = active.serial
      notifyMutationError(t(attemptFailed ? 'messageFeed.linkLoadFailed' : 'messageFeed.linkUnavailable'))
      setRequest(null)
      return
    }
    if (!message) {
      if (hasMore && !isLoading && attemptedPage.current !== pageAttempt) {
        attemptedPage.current = pageAttempt
        // The query's cancelRefetch:false deduplicates in-flight page reads.
        void loadMore().catch(() => setFailedPage(pageAttempt))
      }
      return
    }
    virtualTranscriptFor(container)?.scrollToKey(active.id)
    // Date groups expand in the feed's effect. Wait for that commit, scoped
    // to this pane: the main feed and reply panel can contain the same root.
    let frame = 0
    let observer: MutationObserver | null = null
    const reveal = () => {
      const element = Array.from(container.querySelectorAll<HTMLElement>('[data-message-id]'))
        .find((row) => row.dataset.messageId === active.id)
      if (!element) return false
      completed.current = active.serial
      setSelected({ element, serial: active.serial })
      observer?.disconnect()
      return true
    }
    frame = window.requestAnimationFrame(() => {
      if (!reveal()) {
        observer = new MutationObserver(reveal)
        observer.observe(container, { childList: true, subtree: true })
      }
    })
    return () => {
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [active, container, failedPage, hasMore, isLoading, loadMore, loaded, messages, pageCount, releasePin, t])

  useEffect(() => {
    if (!selected) return
    if (!active || selected.serial !== active.serial) {
      setSelected(null)
      return
    }
    const { element } = selected
    releasePin()
    element.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'center' })
    element.classList.add('admin-msg-highlight')
    const timer = window.setTimeout(() => {
      setRequest((current) => current?.serial === selected.serial ? null : current)
    }, 5000)
    return () => {
      window.clearTimeout(timer)
      element.classList.remove('admin-msg-highlight')
    }
  }, [active, reducedMotion, releasePin, selected])

  return { jumpToMessage, revealMessageId }
}
