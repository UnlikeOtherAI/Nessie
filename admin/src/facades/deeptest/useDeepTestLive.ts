import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import type {
  FindingAnnouncement,
  Review,
  ReviewPart,
  ReviewPartKind,
} from '../../components/features/deep-test/deep-test-model'
import { getBaseUrl } from '../../lib/api-client'
import { deepTestKeys } from './keys'

const buildDeepTestWsUrl = (projectId: string, token: string | null, after: number): string => {
  const path = `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/ws`
  const baseUrl = getBaseUrl()
  const url = baseUrl
    ? new URL(baseUrl)
    : new URL(`${window.location.protocol}//${window.location.host}`)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = path
  url.searchParams.set('after', String(after))
  if (token) url.searchParams.set('token', token)
  return url.toString()
}

export type DeepTestLiveState = {
  announcements: FindingAnnouncement[]
  clearAnnouncements: () => void
  connected: boolean
  liveReview: Review | null
  trackParts: Partial<Record<ReviewPartKind, ReviewPart>>
}

export const useDeepTestLive = (options: {
  enabled: boolean
  onFindingAnnouncement?: (finding: FindingAnnouncement) => void
  projectId: string | undefined
  token: string | null
}): DeepTestLiveState => {
  const { enabled, onFindingAnnouncement, projectId, token } = options
  const queryClient = useQueryClient()
  const [connected, setConnected] = useState(false)
  const [liveReview, setLiveReview] = useState<Review | null>(null)
  const [trackParts, setTrackParts] = useState<Partial<Record<ReviewPartKind, ReviewPart>>>({})
  const [announcements, setAnnouncements] = useState<FindingAnnouncement[]>([])
  const onFindingRef = useRef(onFindingAnnouncement)
  onFindingRef.current = onFindingAnnouncement

  useEffect(() => {
    setLiveReview(null)
    setTrackParts({})
    setAnnouncements([])
    setConnected(false)
  }, [projectId])

  useEffect(() => {
    if (!enabled || !projectId) {
      setConnected(false)
      return
    }
    let closed = false
    let lastSeq = 0
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    const connect = () => {
      if (closed) return
      const ws = new WebSocket(buildDeepTestWsUrl(projectId, token, lastSeq))
      socket = ws

      ws.addEventListener('message', (event) => {
        if (closed) return
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>
          if (msg.type === 'ready') {
            setConnected(true)
          } else if (msg.type === 'track.update' && msg.track && msg.part) {
            const track = msg.track as ReviewPartKind
            const part = msg.part as ReviewPart
            setTrackParts((prev) => ({ ...prev, [track]: part }))
          } else if (msg.type === 'review' && msg.review) {
            setLiveReview(msg.review as Review)
            setTrackParts({})
            void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
          } else if (msg.type === 'finding' && msg.finding) {
            const finding = msg.finding as FindingAnnouncement
            if (finding.eventSeq > lastSeq) lastSeq = finding.eventSeq
            setAnnouncements((prev) => {
              if (prev.some((item) => item.eventSeq === finding.eventSeq && item.findingId === finding.findingId)) {
                return prev
              }
              return [finding, ...prev].slice(0, 50)
            })
            onFindingRef.current?.(finding)
            void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
          } else if (msg.type === 'report') {
            void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
          } else if (msg.type === 'track.event' && msg.event && typeof (msg.event as { seq?: unknown }).seq === 'number') {
            const seq = (msg.event as { seq: number }).seq
            if (seq > lastSeq) lastSeq = seq
          } else if (msg.type === 'heartbeat' && typeof msg.seq === 'number' && msg.seq > lastSeq) {
            lastSeq = msg.seq
          }
        } catch {
          // Ignore malformed frames.
        }
      })

      ws.addEventListener('close', (ev) => {
        if (closed) return
        setConnected(false)
        // Do not aggressively reconnect when auth or project access is denied.
        if (ev.code === 4001 || ev.code === 4403 || ev.code === 4404 || ev.code === 4503) return
        retryTimer = setTimeout(connect, 2500)
      })

      ws.addEventListener('error', () => {
        try { ws.close() } catch { /* ignore */ }
      })
    }

    connect()

    return () => {
      closed = true
      clearTimeout(retryTimer)
      if (socket && socket.readyState <= WebSocket.OPEN) {
        try { socket.close() } catch { /* ignore */ }
      }
    }
  }, [enabled, projectId, queryClient, token])

  return {
    announcements,
    clearAnnouncements: () => setAnnouncements([]),
    connected,
    liveReview,
    trackParts,
  }
}
