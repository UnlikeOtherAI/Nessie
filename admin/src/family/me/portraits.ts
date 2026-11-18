import { familyAsset } from '../shell'

/**
 * The family's portraits a person may take as their picture
 * (`admin/public/family/avatars/`). A chosen portrait is uploaded as that
 * person's ordinary profile picture: there is no second kind of avatar.
 */
export const FAMILY_PORTRAITS = Array.from({ length: 12 }, (_, index) =>
  `avatar-${String(index + 1).padStart(2, '0')}`)

export type FamilyPortrait = (typeof FAMILY_PORTRAITS)[number]

export const portraitThumbnailUrl = (portrait: FamilyPortrait): string => familyAsset(`avatars/${portrait}-128.webp`)

const portraitImageUrl = (portrait: FamilyPortrait): string => familyAsset(`avatars/${portrait}-512.webp`)

/** The 512 px portrait drawn to PNG, the format every profile picture is saved in. */
export const portraitAsPng = async (portrait: FamilyPortrait): Promise<Blob> => {
  const image = new Image()
  image.decoding = 'async'
  image.src = portraitImageUrl(portrait)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot draw the picture.')
  context.drawImage(image, 0, 0)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be drawn.'))), 'image/png')
  })
}
