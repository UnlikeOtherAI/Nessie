import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthedObjectUrlFromPath } from '../../../../../hooks/useAuthedFile'
import { useAuthSession } from '../../../../../providers/AuthSessionProvider'
import { Notice } from '../../../../primitives/Notice'
import { Dialog } from '../../../../shared/Dialog'
import { EmptyState } from '../../../../shared/EmptyState'
import { picturesFolderLabel } from '../newsletter-format'
import { PICTURE_ACCEPT, useNewsletterPictures, type NewsletterPicture } from './pictures'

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
 * Choose a picture: the team's pictures folder in Documents, newest first,
 * and Upload, which puts the file in that same folder so it is there next
 * time. Where the folder is, and where to change it, is said in one line.
 */
export const PicturePicker = ({ onClose, onPick, value }: {
  onClose: () => void
  onPick: (pictureId: string) => void
  value: string | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const { folder, loading, pictures, upload, uploading } = useNewsletterPictures()
  const input = useRef<HTMLInputElement | null>(null)
  const [failed, setFailed] = useState(false)

  const add = async (file: File) => {
    setFailed(false)
    try {
      onPick(await upload(file))
    } catch {
      setFailed(true)
    }
  }

  return (
    <Dialog
      description={folder ? t('builder.pictures.folderLine', { path: picturesFolderLabel(folder) }) : t('builder.pictures.noFolder')}
      onClose={onClose}
      open
      size="lg"
      title={t('builder.pictures.title')}
    >
      <div className="grid gap-4 pt-3">
        {failed ? <Notice tone="danger">{t('builder.pictures.uploadFailed')}</Notice> : null}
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
              <Tile key={picture.id} onPick={() => onPick(picture.id)} picture={picture}
                selected={picture.id === value} />
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  )
}
