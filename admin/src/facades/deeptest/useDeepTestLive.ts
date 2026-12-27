import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import {
  liveRetryDelayMs,
  withAnnouncement,
  type FindingAnnouncement,
  type Review,
  type ReviewPart,
  type ReviewPartKind,
} from '../../lib/deep-test-model'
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

/** Every update is followed by one fresh read of the project, not one read each. */
const REFRESH_DELAY_MS = 1_000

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
  /** The review the page shows. A new one gets a stream of its own. */
  reviewId: string | undefined
  token: string | null
}): DeepTestLiveState => {
  const { enabled, onFindingAnnouncement, projectId, reviewId, token } = options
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
  }, [projectId, reviewId])

  useEffect(() => {
    if (!enabled || !projectId || !reviewId) {
      setConnected(false)
      return
    }
    let closed = false
    let lastSeq = 0
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    let standing: string | null = null
    let refused = 0
    const announced = new Set<string>()

    const refreshProject = () => {
      refreshTimer ??= setTimeout(() => {
        refreshTimer = undefined
        // Findings can arrive faster than one read takes, so a read under way is left to finish.
        void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) }, { cancelRefetch: false })
      }, REFRESH_DELAY_MS)
    }

    const connect = () => {
      if (closed) return
      const ws = new WebSocket(buildDeepTestWsUrl(projectId, token, lastSeq))
      socket = ws

      ws.addEventListener('message', (event) => {
        if (closed) return
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>
          if (msg.type === 'ready') {
            refused = 0
            setConnected(true)
          } else if (msg.type === 'track.update' && msg.track && msg.part) {
            const track = msg.track as ReviewPartKind
            const part = msg.part as ReviewPart
            setTrackParts((prev) => ({ ...prev, [track]: part }))
          } else if (msg.type === 'review' && msg.review) {
            const review = msg.review as Review
            setLiveReview(review)
            setTrackParts({})
            // Progress is already in the message; only these change what else the page shows.
            const next = JSON.stringify([review.state, review.findings, review.parts.map((part) => part.state)])
            if (standing !== null && standing !== next) refreshProject()
            standing = next
          } else if (msg.type === 'finding' && msg.finding) {
            const finding = msg.finding as FindingAnnouncement
            if (finding.eventSeq > lastSeq) lastSeq = finding.eventSeq
            setAnnouncements((prev) => withAnnouncement(prev, finding))
            if (finding.eventType === 'finding.proposed' && !announced.has(finding.findingId)) {
              announced.add(finding.findingId)
              onFindingRef.current?.(finding)
            }
            refreshProject()
          } else if (msg.type === 'report') {
            refreshProject()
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
        retryTimer = setTimeout(connect, liveRetryDelayMs(refused))
        refused += 1
      })

      ws.addEventListener('error', () => {
        try { ws.close() } catch { /* ignore */ }
      })
    }

    connect()

    return () => {
      closed = true
      clearTimeout(retryTimer)
      clearTimeout(refreshTimer)
      if (socket && socket.readyState <= WebSocket.OPEN) {
        try { socket.close() } catch { /* ignore */ }
      }
    }
  }, [enabled, projectId, queryClient, reviewId, token])

  return {
    announcements,
    clearAnnouncements: () => setAnnouncements([]),
    connected,
    liveReview,
    trackParts,
  }
}
