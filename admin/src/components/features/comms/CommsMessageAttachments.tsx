import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { useEffect, useRef, useState } from 'react'
import { Download, File, FileArchive, FileAudio, FileImage, FileText, FileVideo, Play } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointProvider, CommsMessage, CommsMessageAttachment } from '@nessie/schemas'

import { Pill } from '../../primitives/Pill'
import { canViewAttachment, type ViewableAttachment } from '../../shared/AttachmentViewer'
import { downloadAuthedPath } from '../../../lib/uploads'
import { useAuthedObjectUrlFromPath, useAuthedObjectUrlStateFromPath } from '../../../hooks/useAuthedFile'
import { formatBytes } from '../../../lib/upload-xhr'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useCommsAttachmentActions } from './comms-attachment-actions'
import { isMetaProvider, providerName } from './provider-names'

type StoredFile = CommsMessageAttachment & { id: string; downloadUrl: string; contentType: string; name: string }

const isStored = (attachment: CommsMessageAttachment): attachment is StoredFile =>
  Boolean(attachment.id && attachment.downloadUrl && attachment.contentType && attachment.name)

/** Formats every browser draws; anything else with a preview shows the preview, the rest is a file. */
const DRAWN_IMAGES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])

const isPicture = (file: StoredFile): boolean =>
  file.contentType.startsWith('image/') && (DRAWN_IMAGES.has(file.contentType) || Boolean(file.thumbnailUrl))

const viewable = (file: StoredFile): ViewableAttachment => ({
  id: file.id, filename: file.name, mime: file.contentType,
})

const FileGlyph = ({ contentType }: { contentType: string }) => {
  const Glyph = contentType.startsWith('image/') ? FileImage
    : contentType.startsWith('video/') ? FileVideo
      : contentType.startsWith('audio/') ? FileAudio
        : contentType === 'application/pdf' || contentType.startsWith('text/') ? FileText
          : /zip|compressed|tar|rar|7z/.test(contentType) ? FileArchive : File
  return <Glyph aria-hidden="true" className="h-5 w-5 shrink-0 text-[color:var(--tx3)]" strokeWidth={1.8} />
}

/** One picture: the preview, never the original, opening the full-size viewer. */
const Picture = ({ file, single }: { file: StoredFile; single: boolean }) => {
  const { t } = useTranslation('comms')
  const { token } = useAuthSession()
  const actions = useCommsAttachmentActions()
  const url = useAuthedObjectUrlFromPath(file.thumbnailUrl ?? file.downloadUrl, token)
  // Alone, the picture keeps its shape inside a 320 px box; in a grid each
  // tile is square and the picture fills it.
  const box = single ? 'h-auto w-auto max-h-80 max-w-full object-contain' : 'h-full w-full object-cover'
  return (
    <button
      aria-label={t('attachments.openNamed', { name: file.name })}
      className={`block overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] ${
        single ? 'w-fit max-w-[min(320px,100%)]' : 'aspect-square w-full'}`}
      data-testid="comms-attachment-image"
      onClick={() => actions?.open(viewable(file))}
      type="button"
    >
      {url ? (
        <img
          alt={file.name}
          className={`block ${box}`}
          decoding="async"
          height={file.height ?? undefined}
          loading="lazy"
          src={url}
          width={file.width ?? undefined}
        />
      ) : (
        <span className={`block ${single ? 'h-40 w-56 max-w-full' : 'aspect-square w-full'}`} />
      )}
    </button>
  )
}

/** A video plays in place; its bytes are fetched only when the reader asks. */
const Video = ({ file }: { file: StoredFile }) => {
  const { t } = useTranslation('comms')
  const { token } = useAuthSession()
  const [playing, setPlaying] = useState(false)
  const [keepAlive, setKeepAlive] = useState(false)
  const startRequested = useRef(false)
  const poster = useAuthedObjectUrlFromPath(file.thumbnailUrl, token)
  const sourceState = useAuthedObjectUrlStateFromPath(playing ? file.downloadUrl : null, token)
  const source = sourceState.url
  useTranscriptRowRetention(keepAlive)
  useEffect(() => {
    if (sourceState.error) { setKeepAlive(false); setPlaying(false) }
  }, [sourceState.error])
  if (playing && source) {
    return (
      <video
        aria-label={file.name}
        autoPlay
        onCanPlay={(event) => {
          if (!startRequested.current) return
          startRequested.current = false
          void event.currentTarget.play().catch(() => setKeepAlive(false))
        }}
        onPlay={() => setKeepAlive(true)}
        onPause={() => setKeepAlive(false)}
        onEnded={() => setKeepAlive(false)}
        onError={() => { setKeepAlive(false); setPlaying(false) }}
        className="block max-h-80 w-full max-w-[min(320px,100%)] rounded-xl bg-black"
        controls
        data-testid="comms-attachment-video"
        poster={poster ?? undefined}
        src={source}
      />
    )
  }
  return (
    <button
      aria-label={t('attachments.playNamed', { name: file.name })}
      className="relative flex h-40 w-full max-w-[min(320px,100%)] items-center justify-center overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--overlay-weak)]"
      data-testid="comms-attachment-video"
      disabled={playing}
      onClick={() => { startRequested.current = true; setKeepAlive(true); setPlaying(true) }}
      type="button"
    >
      {poster ? <img alt="" className="absolute inset-0 h-full w-full object-cover" src={poster} /> : null}
      <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[var(--scrim-strong)] text-[color:var(--tx)]">
        <Play aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
      </span>
    </button>
  )
}

/** A voice message or other audio, with the browser's own controls. */
const Audio = ({ file }: { file: StoredFile }) => {
  const { token } = useAuthSession()
  const source = useAuthedObjectUrlFromPath(file.downloadUrl, token)
  return source ? (
    <audio aria-label={file.name} className="block w-full max-w-[min(320px,100%)]" controls
      data-testid="comms-attachment-audio" preload="metadata" src={source} />
  ) : <span className="block h-[54px] w-full max-w-[min(320px,100%)] rounded-full bg-[color:var(--overlay-weak)]" />
}

/** Any other file: what it is, its name and size, and Download; a PDF also opens in the viewer. */
const FileCard = ({ file }: { file: StoredFile }) => {
  const { t } = useTranslation('comms')
  const { token } = useAuthSession()
  const actions = useCommsAttachmentActions()
  const [downloading, setDownloading] = useState(false)
  const openable = canViewAttachment(viewable(file))
  const download = () => {
    setDownloading(true)
    void downloadAuthedPath(file.downloadUrl, file.name, token)
      .catch(() => undefined)
      .finally(() => setDownloading(false))
  }
  return (
    <div
      className="flex w-full max-w-[min(320px,100%)] items-center gap-2.5 rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] px-3 py-2"
      data-testid="comms-attachment-file"
    >
      <FileGlyph contentType={file.contentType} />
      {/* No width of its own, so a long name never widens the bubble it sits in; it truncates. */}
      <div className="w-0 min-w-0 flex-1">
        {openable ? (
          <button className="block max-w-full truncate text-left text-sm font-medium text-[color:var(--tx)] hover:underline"
            onClick={() => actions?.open(viewable(file))} title={file.name} type="button">
            {file.name}
          </button>
        ) : <span className="block truncate text-sm font-medium text-[color:var(--tx)]" title={file.name}>{file.name}</span>}
        <span className="block text-xs text-[color:var(--tx3)]">
          {file.sizeBytes ? formatBytes(Number(file.sizeBytes)) : null}
        </span>
      </div>
      <button
        aria-label={t('attachments.downloadNamed', { name: file.name })}
        className="comms-icon-button shrink-0"
        disabled={downloading}
        onClick={download}
        title={t('attachments.download')}
        type="button"
      >
        <Download aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
      </button>
    </div>
  )
}

/**
 * What a message carried, as the reader takes it in (docs/plans/2026-09-28-comms/
 * inbox.md §4): pictures as previews — several in a small grid — that open
 * full size, videos and voice messages that play in place, and any other file
 * as a card to download. Something Nessie holds no file for keeps its name; a
 * download still on its way says so, and one given up on offers Try again to
 * a person who manages the channel.
 */
export const CommsMessageAttachments = ({ message, provider }: {
  message: CommsMessage; provider: CommsEndpointProvider
}) => <CommsAttachments attachments={message.attachments} messageId={message.id}
  provider={provider} spaced={Boolean(message.body)} />

/** The same file renderer also presents an authorized frozen email selection. */
export const CommsAttachments = ({ attachments, messageId, provider, spaced = false }: {
  attachments: CommsMessageAttachment[]; messageId?: string; provider: CommsEndpointProvider; spaced?: boolean
}) => {
  const { t } = useTranslation('comms')
  const actions = useCommsAttachmentActions()
  if (attachments.length === 0) return null
  const files = attachments.filter(isStored)
  const pictures = files.filter(isPicture)
  const videos = files.filter((file) => !isPicture(file) && file.contentType.startsWith('video/'))
  const audio = files.filter((file) => !isPicture(file) && file.contentType.startsWith('audio/'))
  const others = files.filter((file) => !pictures.includes(file) && !videos.includes(file) && !audio.includes(file))
  const labels = attachments.filter((attachment) => !isStored(attachment))
  const fetching = labels.some((label) => label.fetch === 'pending')
  const failed = labels.some((label) => label.fetch === 'failed')
  const nothingToFetch = labels.length > 0 && !fetching && !failed
  return (
    <div className={`flex w-full min-w-0 flex-col gap-2 ${spaced ? 'mt-2' : ''}`} data-testid="comms-attachments">
      {pictures.length === 1 ? <Picture file={pictures[0]!} single /> : null}
      {pictures.length > 1 ? (
        // Fixed-width tracks, not fractions: a picture's own size never widens the bubble.
        <div className="grid w-full grid-cols-[repeat(2,minmax(0,157px))] gap-1.5">
          {pictures.map((file) => <Picture file={file} key={file.id} single={false} />)}
        </div>
      ) : null}
      {videos.map((file) => <Video file={file} key={file.id} />)}
      {audio.map((file) => <Audio file={file} key={file.id} />)}
      {others.map((file) => <FileCard file={file} key={file.id} />)}
      {labels.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {labels.map((label, index) => (
            // A label has no file, so its position is what tells two photos apart.
            <Pill key={`${label.kind}-${index}`} radius="chip" size="sm" uppercase={false}>
              {t(`attachments.${label.kind}`)}
            </Pill>
          ))}
          {fetching ? <span className="text-xs text-[color:var(--tx3)]">{t('attachments.fetching')}</span> : null}
          {failed ? <span className="text-xs text-[color:var(--tx3)]">{t('attachments.failed')}</span> : null}
          {failed && actions?.retry && messageId ? (
            <button
              className="comms-text-button"
              disabled={actions.retrying === messageId}
              onClick={() => actions.retry?.(messageId)}
              type="button"
            >
              {t('attachments.retry')}
            </button>
          ) : null}
          {nothingToFetch && isMetaProvider(provider) ? (
            <span className="text-xs text-[color:var(--tx3)]">
              {t('attachments.openToView', { provider: providerName(t, provider) })}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
