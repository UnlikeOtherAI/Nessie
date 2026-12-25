const MAX_EDGE = 2_000
const MAX_BYTES = 1_500_000

/** A name no other file in the folder has, so the page can use the picture by it. */
export const freePictureName = (name: string, taken: ReadonlySet<string>): string => {
  const dot = name.lastIndexOf('.')
  const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot).toLowerCase()] : [name, '']
  const plain = stem.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'picture'
  for (let count = 1; ; count += 1) {
    const candidate = `${plain}${count > 1 ? `-${count}` : ''}${end}`
    if (!taken.has(candidate)) return candidate
  }
}

/**
 * A photo as a web page wants it: no longer than 2000 pixels, as a JPEG. A
 * small file, a drawing, and anything this browser cannot read stay as they are.
 */
export const pictureForWeb = async (file: File): Promise<File> => {
  if (file.size <= MAX_BYTES || !/^image\/(?:jpeg|png|webp|heic|heif)$/.test(file.type)) return file
  const picture = await createImageBitmap(file).catch(() => null)
  if (!picture) return file
  const scale = Math.min(1, MAX_EDGE / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(picture.width * scale)
  canvas.height = Math.round(picture.height * scale)
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
  return blob && blob.size < file.size
    ? new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' }) : file
}
