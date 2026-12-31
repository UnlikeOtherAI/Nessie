import { ChannelPanelHost, useChannelPresentation } from '../../../primitives/ChannelPanelHost'
import { readNativeShellInfo } from '../../../../lib/native-shell'
import { useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChannelFileRecord } from '../../../../facades/channels/files'
import { useAuthedObjectUrlFromPath } from '../../../../hooks/useAuthedFile'
import { useSeenInViewport } from '../../../../hooks/useSeenInViewport'
import { attachmentPreviewPath } from '../../../../lib/uploads'
import { familyForFilename, familyTone, type FileFamily } from '../../../shared/file-icons'
import { KnowledgeGlyph, knowledgeIconForFamily, knowledgeIconForMime } from '../../knowledge/knowledge-icons'

/** An image is an image whatever it is called; anything else goes by its name. */
const familyOf = (file: ChannelFileRecord): FileFamily =>
  file.kind === 'image' ? 'image' : familyForFilename(file.filename)

/** The message time is distinct from upload time and remains useful if the author is unavailable. */
export const fileOrigin = (file: ChannelFileRecord, locale: string) => {
  const { authorName, threadTitle, sentAt } = file.source ?? {}
  const date = new Date(sentAt ?? file.createdAt)
  const time = Number.isNaN(date.valueOf()) ? '' : date.toLocaleString(locale, {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  })
  const context = [threadTitle, authorName].filter(Boolean).join(' · ')
  return { context, time }
}

/** Reuse the feed's authenticated thumbnail, the Docs file glyph and the shared preview. */
export const ChannelFileTile = ({
  file,
  onOpen,
  restoreFocus,
  token,
}: {
  file: ChannelFileRecord
  onOpen: (file: ChannelFileRecord) => void
  restoreFocus?: boolean
  token: string | null
}) => {
  const { t, i18n } = useTranslation('common')
  const { context, time } = fileOrigin(file, i18n.language)
  const [tile, seen] = useSeenInViewport<HTMLButtonElement>()
  useLayoutEffect(() => {
    if (!restoreFocus || !tile.current) return
    tile.current.focus({ preventScroll: true })
    tile.current.scrollIntoView({ block: 'nearest' })
  }, [restoreFocus, tile])
  // A stored image the browser cannot decode falls back to its glyph.
  const [undrawable, setUndrawable] = useState(false)
  const imagePath = file.kind === 'image' && !undrawable ? attachmentPreviewPath(file) : null
  const image = useAuthedObjectUrlFromPath(seen ? imagePath : null, token)
  const family = familyOf(file)
  const isChannel = useChannelPresentation()
  const native = isChannel && readNativeShellInfo()?.channelPanels === 1
  const [thumbnail, setThumbnail] = useState<{ source: string; artwork: string } | null>(null)
  const artwork = thumbnail?.source === image ? thumbnail?.artwork : undefined
  const publishThumbnail = (img: HTMLImageElement) => {
    if (!native || !image || !img.naturalWidth || !img.naturalHeight) return
    // Share only the already-authorized thumbnail, downsampled in memory. The original stays in the file viewer.
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 144 / Math.max(img.naturalWidth, img.naturalHeight))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return
    try {
      context.drawImage(img, 0, 0, canvas.width, canvas.height)
      const encoded = canvas.toDataURL('image/png')
      if (encoded.length <= 128 * 1024) setThumbnail({ source: image, artwork: encoded })
    } catch { /* The mounted image remains available if WebKit cannot export its pixels. */ }
  }
  const label = [t('viewNamed', { name: file.filename }), context, time].filter(Boolean).join(', ')
  const controls = native && (!image || artwork) ? [{
    id: file.id, role: 'file' as const, label: file.filename, detail: label, symbol: family, artwork, activate: () => onOpen(file),
  }] : []

  return (
    <ChannelPanelHost layout="tile" id="file" label={label} actions={controls}>
    <button
      aria-label={label}
      className={[
        'group flex w-full min-w-0 flex-col gap-1 text-left rounded-[var(--radius-md)] p-1.5',
        'hover:bg-[var(--overlay-weak)] active:bg-[var(--overlay)]',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
        'focus-visible:outline-[color:var(--accent)]',
      ].join(' ')}
      data-preview={image ? 'image' : 'glyph'}
      data-testid="channel-file-tile"
      onClick={() => onOpen(file)}
      ref={tile}
      title={[file.filename, context, time].filter(Boolean).join('\n')}
      type="button"
    >
      <span
        className={[
          'flex aspect-[3/2] w-full items-center justify-center overflow-hidden',
          'rounded-[var(--radius-sm)] border border-[color:var(--sep)] bg-[var(--overlay-weak)]',
          'group-hover:border-[color:var(--border-strong)]',
        ].join(' ')}
      >
        {image ? (
          <img
            alt=""
            className="h-full w-full object-cover"
            decoding="async"
            draggable={false}
            onLoad={native ? event => publishThumbnail(event.currentTarget) : undefined}
            onError={() => setUndrawable(true)}
            src={image}
          />
        ) : (
          <KnowledgeGlyph
            icon={family === 'unknown' ? knowledgeIconForMime(file.mime) : knowledgeIconForFamily(family)}
            size={36}
            strokeWidth={1.4}
            style={{ color: `var(${familyTone[family]})` }}
          />
        )}
      </span>
      <span
        className={[
          'line-clamp-2 w-full break-words pt-0.5 text-sm font-medium leading-5 text-[color:var(--tx)]',
          'group-hover:text-[color:var(--lnk)]',
        ].join(' ')}
      >
        {file.filename}
      </span>
      {context ? <span className="w-full truncate text-xs text-[color:var(--tx2)]">{context}</span> : null}
      <time className="text-xs text-[color:var(--tx3)]" dateTime={file.source?.sentAt ?? file.createdAt}>{time}</time>
    </button>
    </ChannelPanelHost>
  )
}
