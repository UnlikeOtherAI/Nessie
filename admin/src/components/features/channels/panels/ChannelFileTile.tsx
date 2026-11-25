import { ChannelPanelHost, useChannelPresentation } from '../../../primitives/ChannelPanelHost'
import { readNativeShellInfo } from '../../../../lib/native-shell'
import { useState } from 'react'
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

/**
 * One file of a conversation, drawn like an icon on a desktop: a square
 * preview with its name under it. The whole tile is the button that opens the
 * file in the shared viewer.
 *
 * An image shows itself, from the same authenticated thumbnail the message
 * feed draws and fetched only once the tile has come into view. Every other
 * file shows the glyph and tone Documents gives its family. The face carries
 * nothing else: size, date and sender do not change which file a person opens.
 */
export const ChannelFileTile = ({
  file,
  onOpen,
  token,
}: {
  file: ChannelFileRecord
  onOpen: (file: ChannelFileRecord) => void
  token: string | null
}) => {
  const { t } = useTranslation('common')
  const [tile, seen] = useSeenInViewport<HTMLButtonElement>()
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
  const label = t('viewNamed', { name: file.filename })
  const controls = native && (!image || artwork) ? [{
    id: file.id, role: 'file' as const, label: file.filename, detail: label, symbol: family, artwork, activate: () => onOpen(file),
  }] : []

  return (
    <ChannelPanelHost layout="tile" id="file" label={label} actions={controls}>
    <button
      aria-label={label}
      className={[
        'group flex w-full min-w-0 flex-col gap-1.5 rounded-[var(--radius-md)] p-1.5',
        'hover:bg-[var(--overlay-weak)] active:bg-[var(--overlay)]',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
        'focus-visible:outline-[color:var(--accent)]',
      ].join(' ')}
      data-preview={image ? 'image' : 'glyph'}
      data-testid="channel-file-tile"
      onClick={() => onOpen(file)}
      ref={tile}
      title={file.filename}
      type="button"
    >
      <span
        className={[
          'flex aspect-square w-full items-center justify-center overflow-hidden',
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
          'line-clamp-2 min-h-8 break-words text-center text-xs leading-4',
          'text-[color:var(--tx2)] group-hover:text-[color:var(--tx)]',
        ].join(' ')}
      >
        {file.filename}
      </span>
    </button>
    </ChannelPanelHost>
  )
}
