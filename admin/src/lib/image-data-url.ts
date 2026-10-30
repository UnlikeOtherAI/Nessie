/** Convert already fetched image bytes for surfaces that cannot use object URLs. */
export const imageDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(reader.error ?? new Error('avatar read failed'))
  reader.onload = () => resolve(String(reader.result))
  reader.readAsDataURL(blob)
})
