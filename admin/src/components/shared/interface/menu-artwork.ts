// Only transfer pixels the mounted identity already displays. A browser-only or unavailable
// image still has its identity fallback. Source URLs and credentials stay with its resolver.
const thumbnails = new WeakMap<HTMLImageElement, { src: string; data?: string }>()
function thumbnail(image: HTMLImageElement) {
  if (!image.complete || !image.naturalWidth) return undefined
  const src = image.currentSrc
  const previous = thumbnails.get(image)
  if (previous?.src === src) return previous.data
  let data: string | undefined
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 48
    const context = canvas.getContext('2d')
    if (context) {
      const side = Math.min(image.naturalWidth, image.naturalHeight)
      const x = (image.naturalWidth - side) / 2
      const y = (image.naturalHeight - side) / 2
      context.drawImage(image, x, y, side, side, 0, 0, 48, 48)
      data = canvas.toDataURL('image/png')
    }
  } catch {
    try {
      const u = new URL(src)
      if (u.protocol === 'https:' && !u.username && !u.password && src.length <= 2048) data = src
    } catch {}
  }
  thumbnails.set(image, { src, data })
  return data
}

/**
 * The dot a row already shows on its picture: a person's presence, or whether
 * the computer a local agent runs on answers. Read from the mark itself, so
 * the native list shows what the page shows and nothing is asked twice.
 */
export function menuPresence(element: HTMLElement): string | undefined {
  const lead = element.querySelector('.sidebar-menu-lead')
  const agent = lead?.querySelector<HTMLElement>('[data-local-model-state]')?.dataset.localModelState
  if (agent) return agent === 'online' ? 'online' : agent === 'offline' ? 'unavailable' : 'unknown'
  const computer = lead?.querySelector<HTMLElement>('[data-computer-presence]')?.dataset.computerPresence
  if (computer) return computer === 'online' ? 'online' : computer === 'offline' ? 'computer-offline' : 'computer-unknown'
  const person = lead?.querySelector<HTMLElement>('[data-presence]')?.dataset.presence
  return person === 'online' || person === 'away' || person === 'offline' || person === 'unknown' ? person : undefined
}

export function menuArtwork(element: HTMLElement) {
  const lead = element.querySelector('.sidebar-menu-lead')
  const identity = lead?.querySelector<HTMLElement>('[data-interface-identity]')
  if (identity) {
    const image = identity.querySelector('img')
    const avatar = image ? thumbnail(image) : undefined
    const glyph = identity.dataset.interfaceIdentity
    const icon = identity.querySelector<HTMLElement | SVGElement>('[data-icon]')?.dataset.icon
    if (!avatar && !glyph && icon) return { icon }
    return { avatar, glyph }
  }
  const mail = lead?.querySelector<HTMLElement>('[data-mail-provider]')?.dataset.mailProvider
  const provider = lead?.querySelector<HTMLElement>('[data-provider]')?.dataset.provider
  return {
    icon: lead?.querySelector<HTMLElement | SVGElement>('[data-icon]')?.dataset.icon
      ?? (mail ? (mail === 'icloud' ? 'icloud' : 'mail') : provider === 'email' ? 'mail' : provider),
  }
}
