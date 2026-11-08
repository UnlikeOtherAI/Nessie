/** Authored SVG bytes stay vectors; presentation omits the review-only label. */
const images = new Map<string, string>()
export const financeSourceImage = (source: string): string => {
  if (!source.startsWith('data:image/svg+xml')) return source
  const cached = images.get(source)
  if (cached) return cached
  const comma = source.indexOf(',')
  const prefix = source.slice(0, comma + 1)
  const encoded = source.slice(comma + 1)
  const base64 = prefix.includes(';base64,')
  const markup = base64 ? new TextDecoder().decode(Uint8Array.from(atob(encoded), character => character.charCodeAt(0)))
    : decodeURIComponent(encoded)
  const cleaned = markup.replaceAll('FICTIONAL DOCUMENT · WIREFRAME', '')
  const output = prefix + (base64
    ? btoa(Array.from(new TextEncoder().encode(cleaned), byte => String.fromCharCode(byte)).join(''))
    : encodeURIComponent(cleaned))
  images.set(source, output)
  return output
}

export const financeSourceBlob = (source: string): Blob => {
  const clean = financeSourceImage(source)
  const comma = clean.indexOf(',')
  const type = clean.slice(5, comma).split(';')[0]!
  const encoded = clean.slice(comma + 1)
  return clean.slice(0, comma).includes(';base64')
    ? new Blob([Uint8Array.from(atob(encoded), character => character.charCodeAt(0))], { type })
    : new Blob([decodeURIComponent(encoded)], { type })
}
