import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterPictureRef } from '@nessie/schemas'

import { useAuthedObjectUrlFromPath } from '../../../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../../../providers/AuthSessionProvider'
import { Notice } from '../../../../primitives/Notice'
import { TabBar } from '../../../../primitives/TabBar'
import { Dialog } from '../../../../shared/Dialog'
import { EmptyState } from '../../../../shared/EmptyState'
import { picturesFolderLabel } from '../newsletter-format'
import { PICTURE_ACCEPT, useNewsletterPictures, type NewsletterPicture } from './pictures'
import { StockPictures } from './StockPictures'

const Tile = ({ onPick, picture, selected }: { onPick: () => void; picture: NewsletterPicture; selected: boolean }) => {
  const { token } = useAuthSession()
  const url = useAuthedObjectUrlFromPath(picture.path, token)
  return (
    <li>
      <button
        aria-pressed={selected}
        className={`grid w-full gap-1 rounded-md p-1 text-left ${
          selected ? 'bg-[color:var(--accent-soft)]' : 'hover:bg-[color:var(--overlay-weak)]'}`}
        onClick={onPick}
        type="button"
      >
        <span className="flex h-24 items-center justify-center overflow-hidden rounded bg-[color:var(--overlay-weak)]">
          {url ? <img alt="" className="h-full w-full object-cover" src={url} /> : null}
        </span>
        <span className="truncate text-xs text-[color:var(--tx2)]">{picture.name}</span>
      </button>
    </li>
  )
}

/**
 * Choose a picture: the team's own, from its pictures folder in Documents,
 * newest first, with Upload, which puts the file in that same folder so it is
 * there next time; or one of Nessie's stock pictures, by industry. Choosing
 * one clears the other. Where the folder is, and where to change it, is said
 * in one line.
 */
export const PicturePicker = ({ onClose, onPick, teamOnly = false, value }: {
  onClose: () => void
  onPick: (picture: NewsletterPictureRef) => void
  /** Only the team's own pictures: for a place that is the team's own by definition, its brand pictures. */
  teamOnly?: boolean
  value: NewsletterPictureRef
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { folder, loading, pictures, upload, uploading } = useNewsletterPictures()
  const input = useRef<HTMLInputElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [source, setSource] = useState<'stock' | 'team'>(value.stockId && !value.pictureId ? 'stock' : 'team')

  const add = async (file: File) => {
    setFailed(false)
    try {
      onPick({ pictureId: await upload(file), stockId: undefined })
    } catch {
      setFailed(true)
    }
  }

  const team = (
    <>
      {failed ? <Notice tone="danger">{t('builder.pictures.uploadFailed')}</Notice> : null}
      <p className="text-xs leading-snug text-[color:var(--tx3)]">
        {folder ? t('builder.pictures.folderLine', { path: picturesFolderLabel(folder) }) : t('builder.pictures.noFolder')}
      </p>
      {folder ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-[color:var(--tx2)]">{t('builder.pictures.count', { count: pictures.length })}</span>
          <input
            accept={PICTURE_ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void add(file)
              event.target.value = ''
            }}
            ref={input}
            type="file"
          />
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={uploading}
            onClick={() => input.current?.click()}
            type="button"
          >
            {uploading ? t('builder.pictures.uploading') : t('builder.pictures.upload')}
          </button>
        </div>
      ) : null}
      {!folder || loading ? null : pictures.length === 0 ? (
        <EmptyState>{t('builder.pictures.empty')}</EmptyState>
      ) : (
        <ul className="grid max-h-[55vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3">
          {pictures.map((picture) => (
            <Tile key={picture.id} onPick={() => onPick({ pictureId: picture.id, stockId: undefined })}
              picture={picture}
              selected={picture.id === value.pictureId} />
          ))}
        </ul>
      )}
    </>
  )

  return (
    <Dialog onClose={onClose} open size="lg" title={t('builder.pictures.title')}>
      <div className="grid gap-4 pt-3">
        {teamOnly ? null : (
          <TabBar
            ariaLabel={t('builder.pictures.source')}
            items={[
              { label: t('builder.pictures.team'), value: 'team' as const },
              { label: t('builder.pictures.stock'), value: 'stock' as const },
            ]}
            onChange={setSource}
            role="radiogroup"
            size="sm"
            value={source}
          />
        )}
        {teamOnly || source === 'team' ? team : (
          <StockPictures onPick={(stockId) => onPick({ pictureId: null, stockId })} value={value.stockId} />
        )}
      </div>
    </Dialog>
  )
}
