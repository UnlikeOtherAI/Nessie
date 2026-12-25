import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { useProfilePicture } from '../../../components/features/settings/AvatarPanel'
import { profileCrop } from '../../../components/shared/CircleImageCropper'
import { uoaAvatarPath } from '../../../components/shared/UserAvatar'
import type { AdminItem, PictureCrop } from '../../../lib/native-admin-presentation'
import { isCurrentTeamContent } from '../../../lib/team-content-context'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { readAdminFile } from './AdminFile'
import { appDrawsPictures } from './drawings'

async function decode(file: File) {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) return null
    return image
  } catch { return null } finally { URL.revokeObjectURL(url) }
}

function render(image: HTMLImageElement, zoom: number, x: number, y: number) {
  const canvas = profileCrop(image, zoom, x, y)
  if (!canvas) return null
  const preview = document.createElement('canvas')
  preview.width = preview.height = 160
  const context = preview.getContext('2d')
  if (!context) return null
  context.drawImage(canvas, 0, 0, preview.width, preview.height)
  return { canvas, value: preview.toDataURL('image/png').split(',')[1]! }
}

/** The size an app that crops the photo itself reports with a choice. */
const photoSize = z.object({ width: z.number().int().positive(), height: z.number().int().positive() })
type Photo = z.infer<typeof photoSize> & { image?: HTMLImageElement }

export function ProfilePicture(frame: AccountFrame) {
  const { me, revision, managedByUoa, busy, hasCustom, hint, handleRemove, handleSave, error } = useProfilePicture()
  if (!me) return <AdminContent {...frame} items={[]} />
  const portrait = managedByUoa ? uoaAvatarPath({ userId: me.user.id }) + '?v=' + revision
    : me.user.avatarAttachmentId ? '/api/attachments/' + encodeURIComponent(me.user.avatarAttachmentId) : undefined
  const items: AdminItem[] = [{ id: 'photo-row', kind: 'row', label: userDisplayLabel(me.user.displayName),
    avatar: true, portrait, detail: hint }]
  return <PictureEditor {...frame} items={items} busy={busy} hasCustom={hasCustom} handleSave={handleSave}
    handleRemove={handleRemove} error={error} />
}

export function PictureEditor({ busy, hasCustom, handleRemove, handleSave, error,
  logo, agentId, ...frame }: AccountFrame & {
  busy: boolean; hasCustom: boolean; handleRemove: () => void; handleSave: (blob: Blob) => Promise<void>
  error: string | null; logo?: boolean; agentId?: string
}) {
  const { t } = useTranslation('settings')
  const items = [...frame.items]
  const { t: agents } = useTranslation('agents')
  const title = agentId ? agents('avatar.title') : t(logo ? 'organization.logo' : 'avatar.title')
  const removeLabel = agentId ? agents('avatar.removeImage') : t(logo ? 'organization.removeLogo' : 'avatar.remove')
  const uploadLabel = agentId ? agents(hasCustom ? 'avatar.replace' : 'avatar.uploadAvatar')
    : logo ? t(hasCustom ? 'organization.replaceLogo' : 'organization.uploadLogo')
    : t(hasCustom ? 'avatar.replacePhoto' : 'avatar.uploadPhoto')
  const { t: common } = useTranslation('common')
  const content = useTeamContentContext()
  const [confirm, remove] = useState(false)
  const [picked, mark] = useState(false)
  const [attempt, read] = useState<string>()
  const [invalid, fail] = useState(false)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [zoom, scale] = useState(1)
  const [x, panX] = useState(0.5)
  const [y, panY] = useState(0.5)
  const [saving, setSaving] = useState(false)
  const native = appDrawsPictures()
  const image = photo?.image
  const crop = useMemo(() => image && render(image, zoom, x, y), [image, zoom, x, y])
  const kept: PictureCrop | undefined = native && photo ? { zoom, x, y } : undefined
  const disabled = busy || saving || !!attempt
  if (confirm) {
    const close = () => remove(false)
    const question = agentId ? agents('avatar.removeTitle') : logo ? removeLabel : t('avatar.removeConfirmationTitle')
    return <AdminContent {...frame} sheet={{ title: question, close, items: [
      { id: 'prompt', kind: 'notice', label: agentId ? agents('avatar.removeWarning') : logo ? t('organization.removeLogoConfirmation')
        : t('avatar.removeConfirmation', { title: title.toLowerCase() }) },
      { id: 'remove', kind: 'button', label: removeLabel, danger: true, primary: true,
        disabled, run: () => { close(); handleRemove() } },
      { id: 'cancel', kind: 'button', label: t('common.cancel'), run: close },
    ] }} />
  }
  if (hasCustom) items.push({ id: 'remove-photo', kind: 'button', danger: true, disabled,
    label: removeLabel, run: () => {
      // The question takes the place of the picker, and an app that crops keeps the chosen file in it.
      if (native) setPhoto(null)
      remove(true)
    } })
  const fileHint = t(logo ? 'organization.logoFileHint' : 'avatar.choosePhoto')
  const edit = (next: Photo | null) => {
    fail(!next); setPhoto(next)
    scale(1); panX(0.5); panY(0.5)
  }
  const save = (blob: Blob) => {
    setSaving(true)
    void handleSave(blob).then(() => setPhoto(null), () => undefined).finally(() => setSaving(false))
  }
  items.push({ id: 'photo-picker', kind: 'profileAvatar', fileId: agentId, selected: attempt, disabled, crop: kept,
    label: uploadLabel, detail: fileHint, error: fileHint,
    run: receipt => {
      if (!receipt || typeof receipt !== 'object' || saving || busy) return
      if ('picked' in receipt && !attempt) {
        if (native) edit(receipt.picked === true ? photoSize.safeParse(receipt).data ?? null : null)
        else { setPhoto(null); mark(receipt.picked === true); fail(receipt.picked !== true) }
        return
      }
      if (!attempt || !('attempt' in receipt) || receipt.attempt !== attempt) return
      const file = readAdminFile(receipt, 'profileAvatar')
      if (!file) { fail(true); mark(false); read(undefined); return }
      // The app has already cropped it to the finished square.
      if (native) { read(undefined); fail(false); save(file); return }
      void decode(file).then(next => {
        if (!isCurrentTeamContent(content)) return
        read(undefined); mark(false)
        edit(next && { width: next.naturalWidth, height: next.naturalHeight, image: next })
      })
    } })
  if (invalid || (image && !crop)) items.push({ id: 'bad-photo', kind: 'notice', tone: 'danger', label: fileHint })
  if (error) items.push({ id: 'save-error', kind: 'notice', tone: 'danger', label: error })
  if (!crop && !kept) {
    if (!native) items.push({ id: 'edit-photo', kind: 'button', primary: true,
      label: agentId ? common('crop.editImage') : t(logo ? 'organization.editLogo' : 'avatar.editPhoto'),
      disabled: disabled || !picked, run: () => read(crypto.randomUUID()) })
  } else {
    const adjust = (id: string, label: string, initial: number, value: number, set: (n: number) => void): AdminItem =>
      ({ id, kind: 'select', label, selected: String(Math.round(value * 100)),
        choices: Array.from({ length: 21 }, (_, index) => {
          const percent = initial + index * (initial ? 10 : 5)
          return { id: String(percent), label: percent + '%', run: () => set(percent / 100) }
        }) })
    if (crop) items.push({ id: 'crop', kind: 'imagePreview', label: title, value: crop.value })
    if (disabled) items.push({ id: 'photo-saving', kind: 'loading' })
    else {
      items.push(adjust('zoom', common('crop.zoom'), 100, zoom, scale))
      if (photo && (zoom > 1 || photo.width > photo.height)) {
        items.push(adjust('horizontal', t('avatar.horizontal'), 0, x, panX))
      }
      if (photo && (zoom > 1 || photo.height > photo.width)) {
        items.push(adjust('vertical', t('avatar.vertical'), 0, y, panY))
      }
      items.push({ id: 'save-photo', kind: 'button',
        label: agentId ? agents('avatar.useAvatar') : t(logo ? 'organization.saveLogo' : 'avatar.savePhoto'),
        primary: true, run: () => {
          if (!crop) { read(crypto.randomUUID()); return }
          setSaving(true)
          crop.canvas.toBlob(blob => {
            if (!isCurrentTeamContent(content)) return
            if (blob) save(blob)
            else { fail(true); setSaving(false) }
          }, 'image/png')
        } })
    }
  }
  return <AdminContent {...frame} items={items} />
}
