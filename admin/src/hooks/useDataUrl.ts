import { useEffect, useState } from 'react'

/** Native avatar views cannot load a WebView blob URL. Send a thumbnail of the same picture. */
export const useDataUrl = (objectUrl: string | null): string | null => {
  const [resolved, setResolved] = useState<{ objectUrl: string; dataUrl: string } | null>(null)

  useEffect(() => {
    if (!objectUrl) return
    const image = new Image()
    let active = true
    image.src = objectUrl
    void image.decode().then(() => {
      if (!active || !image.naturalWidth || !image.naturalHeight) return
      const scale = Math.min(1, 144 / Math.max(image.naturalWidth, image.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      setResolved({ objectUrl, dataUrl: canvas.toDataURL('image/png') })
    }).catch(() => { if (active) setResolved(null) })
    return () => { active = false }
  }, [objectUrl])

  return resolved?.objectUrl === objectUrl ? resolved.dataUrl : null
}
