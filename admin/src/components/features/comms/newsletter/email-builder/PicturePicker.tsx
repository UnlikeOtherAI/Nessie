import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../../../shared/Dialog'
import { EmptyState } from '../../../../shared/EmptyState'
import type { Picture } from '../newsletter-mock-data'
import type { PicturesFolder } from '../newsletter-model'
import { PictureFrame } from './EmailRender'

/**
 * Choose a picture: the team's pictures folder in Documents, newest first,
 * and Upload, which puts the file in that same folder so it is there next
 * time. Where the folder is, and where to change it, is said in one line.
 */
export const PicturePicker = ({ folder, onClose, onPick, onUpload, open, pictures }: {
  folder: PicturesFolder | null
  onClose: () => void
  onPick: (pictureId: string) => void
  onUpload: (name: string) => void
  open: boolean
  pictures: readonly Picture[]
}) => {
  const { t } = useTranslation('commsNewsletter')
  const input = useRef<HTMLInputElement | null>(null)
  return (
    <Dialog
      description={folder ? t('builder.pictures.folderLine', { path: folder.path }) : t('builder.pictures.noFolder')}
      onClose={onClose}
      open={open}
      size="lg"
      title={t('builder.pictures.title')}
    >
      <div className="grid gap-4 pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-[color:var(--tx2)]">{t('builder.pictures.count', { count: pictures.length })}</span>
          <input
            accept="image/*"
            className="hidden"
            onChange={(event) => { const file = event.target.files?.[0]; if (file) onUpload(file.name); event.target.value = '' }}
            ref={input}
            type="file"
          />
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => input.current?.click()} type="button">
            {t('builder.pictures.upload')}
          </button>
        </div>
        {pictures.length === 0 ? (
          <EmptyState>{t('builder.pictures.empty')}</EmptyState>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {pictures.map((picture) => (
              <li key={picture.id}>
                <button className="grid w-full gap-1 rounded-md p-1 text-left hover:bg-[color:var(--overlay-weak)]" onClick={() => onPick(picture.id)} type="button">
                  <PictureFrame alt={picture.name} height={96} picture={picture} />
                  <span className="truncate text-xs text-[color:var(--tx2)]">{picture.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  )
}
