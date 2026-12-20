import { SkeletonBlock } from '../primitives/Skeleton'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { getBaseUrl } from '../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'

export const MediaPlayer = ({ kind, filename, source, onError, onReady, onPlaying, anonymous }: {
  kind: 'audio' | 'video'; filename: string; source: string
  onError: (media: HTMLMediaElement) => void
  onReady?: (media: HTMLMediaElement) => void
  onPlaying?: () => void
  anonymous?: boolean
}) => {
  const Player = kind === 'audio' ? 'audio' : 'video'
  return <Player aria-label={filename}
    className={kind === 'audio' ? 'mx-auto my-8 w-full max-w-md' : 'mx-auto max-h-[70vh] w-full'}
    controls crossOrigin={anonymous ? 'anonymous' : undefined} preload="metadata"
    onError={event => onError(event.currentTarget)} onLoadedMetadata={event => onReady?.(event.currentTarget)}
    onPlaying={onPlaying} src={source} />
}

/** Keep signed media on the object store: a blob URL would require the whole recording first. */
export const StreamingMediaPreview = ({ path, token, kind, filename, fallback }: {
  path: string; token: string | null; kind: 'audio' | 'video'; filename: string; fallback: ReactNode
}) => {
  const { t } = useTranslation('knowledgeContent')
  const [source, setSource] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const renewed = useRef(false)
  const resume = useRef({ time: 0, playing: false })
  const mediaError = (media: HTMLMediaElement) => {
    if (!renewed.current && source?.startsWith('http')) {
      renewed.current = true
      resume.current = { time: media.currentTime, playing: !media.paused }
      setSource(null)
      setAttempt(value => value + 1)
    } else setFailed(true)
  }
  const mediaReady = (media: HTMLMediaElement) => {
    if (resume.current.time) media.currentTime = resume.current.time
    if (resume.current.playing) void media.play().catch(() => undefined)
  }
  useEffect(() => {
    const context = readTeamContentContext()
    const request = new AbortController()
    const abort = () => { request.abort(); setSource(null) }
    context.signal.addEventListener('abort', abort, { once: true })
    if (context.signal.aborted) request.abort()
    const timeout = window.setTimeout(() => request.abort(), 30_000)
    let objectUrl: string | null = null
    let disposed = false
    const headers = new Headers()
    if (token) headers.set('authorization', `Bearer ${token}`)
    // The range limits the discovery request when the object store supports it.
    headers.set('range', 'bytes=0-0')
    void fetch(`${getBaseUrl()}${path}`, { headers, signal: request.signal }).then(async response => {
      if (!response.ok) throw new Error('Media unavailable')
      let url: string
      if (response.redirected) {
        url = response.url
        await response.body?.cancel()
      } else {
        // Filesystem installations have no public signed URL. Preserve playback there.
        const blob = await response.blob()
        if (disposed || !isCurrentTeamContent(context)) return
        objectUrl = URL.createObjectURL(blob)
        url = objectUrl
      }
      if (!disposed && isCurrentTeamContent(context)) setSource(url)
    }).catch(() => {
      if (!disposed && isCurrentTeamContent(context)) setFailed(true)
    }).finally(() => {
      window.clearTimeout(timeout)
    })
    return () => {
      disposed = true
      request.abort()
      window.clearTimeout(timeout)
      context.signal.removeEventListener('abort', abort)
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [attempt, path, token])
  if (failed) return <>{fallback}</>
  if (!source) return <div aria-label={t('loadingPreview')} className="w-full py-4" role="status">
    <SkeletonBlock className={kind === 'audio' ? 'h-12 w-full' : 'aspect-video w-full'} />
  </div>
  return <MediaPlayer kind={kind} filename={filename} source={source} onError={mediaError} onReady={mediaReady}
    onPlaying={() => { renewed.current = false }} />
}
