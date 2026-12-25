import type { Picture } from './boxes'

const PICTURE = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|heic);base64,/i
const DRAWING = /^data:image\/svg\+xml((?:;[^,;]*)*),/i

const wordsOf = (binary: string): string =>
  decodeURIComponent([...binary].map(letter => `%${letter.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''))

/** A picture written into the page itself. The phone decodes it from its own address. */
export const writtenPicture = (address: string): Picture | null => {
  const text = address.trim()
  if (PICTURE.test(text)) return { key: text }
  const drawing = DRAWING.exec(text)
  if (!drawing) return null
  const rest = text.slice(drawing[0].length)
  try {
    return { svg: /;base64/i.test(drawing[1] ?? '') ? wordsOf(atob(rest.replace(/\s+/g, ''))) : decodeURIComponent(rest) }
  } catch {
    return null
  }
}

/** The size a drawing gives itself; a browser takes 300 by 150 where it gives none. */
export const drawingSize = (svg: string): { width: number; height: number } => {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? ''
  const own = (name: string): number | undefined =>
    Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(tag)?.[1]) || undefined
  const view = (/\sviewBox\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? '').trim().split(/[\s,]+/).map(Number)
  const [wide, high] = view.length === 4 && view[2]! > 0 && view[3]! > 0 ? [view[2]!, view[3]!] : [300, 150]
  const width = own('width')
  const height = own('height')
  if (width && height) return { width, height }
  if (width) return { width, height: width * high / wide }
  if (height) return { width: height * wide / high, height }
  return { width: wide, height: high }
}
