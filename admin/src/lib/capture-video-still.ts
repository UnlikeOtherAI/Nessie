import { EMAIL_MEDIA_LIMITS } from '@nessie/schemas'

/** Capture a frame about one second in from a browser-playable video. */
export const captureVideoStill = async (src: string, filename: string, signal: AbortSignal): Promise<File> => {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
  const waitFor = (event: 'loadeddata' | 'seeked') => new Promise<void>((resolve, reject) => {
    deadline.throwIfAborted()
    const cleanup = () => {
      deadline.removeEventListener('abort', fail)
      video.removeEventListener('error', fail)
      video.removeEventListener(event, ready)
    }
    const fail = () => { cleanup(); reject(new Error('Video frame is unavailable')) }
    const ready = () => { cleanup(); resolve() }
    video.addEventListener(event, ready)
    video.addEventListener('error', fail)
    deadline.addEventListener('abort', fail, { once: true })
  })
  try {
    const loaded = waitFor('loadeddata')
    video.src = src
    await loaded
    if (video.duration > 0) {
      const seeked = waitFor('seeked')
      video.currentTime = Math.min(1, video.duration / 2)
      await seeked
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.min(video.videoWidth, EMAIL_MEDIA_LIMITS.renditionWidth)
    canvas.height = Math.max(1, Math.round(video.videoHeight * canvas.width / video.videoWidth))
    const context = canvas.getContext('2d')
    if (!canvas.width || !context) throw new Error('Video frame is unavailable')
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const image = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Video frame is unavailable')), 'image/jpeg', 0.9)
    })
    deadline.throwIfAborted()
    return new File([image], filename, { type: image.type })
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}
