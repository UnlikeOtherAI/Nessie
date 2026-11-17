/**
 * A Drive file id from what a person pastes: the id itself, or a Google Docs,
 * Sheets, Slides or Drive link. This reads the link's structure only — host,
 * the `/d/<id>` path segment or the `id` query parameter — and returns null
 * for anything else, so a tool asks for a real link instead of guessing.
 */

const ID = /^[A-Za-z0-9_-]{10,200}$/
const GOOGLE_FILE_HOSTS = new Set(['docs.google.com', 'drive.google.com'])

export const googleFileIdFrom = (reference: string): string | null => {
  const trimmed = reference.trim()
  if (ID.test(trimmed)) return trimmed
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !GOOGLE_FILE_HOSTS.has(url.hostname)) return null
  const segments = url.pathname.split('/')
  const marker = segments.indexOf('d')
  const fromPath = marker >= 0 ? segments[marker + 1] : undefined
  if (fromPath && ID.test(fromPath)) return fromPath
  const fromQuery = url.searchParams.get('id')
  return fromQuery && ID.test(fromQuery) ? fromQuery : null
}
