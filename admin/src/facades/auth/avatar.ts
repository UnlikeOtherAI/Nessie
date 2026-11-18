import { useState } from 'react'

import { uploadAttachment } from '../../lib/uploads'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useRemoveMyUoaAvatar, useUpdateMyAvatar, useUploadMyUoaAvatar } from './hooks'

/**
 * The one way the signed-in person's own picture is saved or removed, for
 * every surface that offers it (Settings › Profile, the family's Me page).
 *
 * Where it is stored depends on who owns the profile. A UOA session's picture
 * belongs to UnlikeOtherAI: the image is relayed straight to
 * `PUT /api/auth/me/avatar/uoa` and nothing is kept locally. Deployments with
 * no UOA keep the local upload (`PATCH /api/auth/me/avatar`).
 */
export const useMyAvatar = () => {
  const { me, token } = useAuthSession()
  const updateAvatar = useUpdateMyAvatar()
  const uploadUoaAvatar = useUploadMyUoaAvatar()
  const removeUoaAvatar = useRemoveMyUoaAvatar()
  const [uploading, setUploading] = useState(false)
  const managedByUoa = me?.auth.providerType === 'uoa'

  /** Save a PNG image (a cropped photo, or a portrait drawn to PNG) as the person's picture. */
  const save = async (image: Blob): Promise<void> => {
    setUploading(true)
    try {
      const file = new File([image], 'avatar.png', { type: 'image/png' })
      if (managedByUoa) {
        await uploadUoaAvatar.mutateAsync(file)
      } else {
        const attachment = await uploadAttachment(file, token)
        await updateAvatar.mutateAsync(attachment.id)
      }
    } finally {
      setUploading(false)
    }
  }

  const remove = (onError: (error: unknown) => void): void => {
    if (managedByUoa) removeUoaAvatar.mutate(undefined, { onError })
    else updateAvatar.mutate(null, { onError })
  }

  return {
    busy: uploading || updateAvatar.isPending || uploadUoaAvatar.isPending || removeUoaAvatar.isPending,
    managedByUoa,
    remove,
    save,
  }
}
