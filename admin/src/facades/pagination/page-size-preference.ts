import { DEFAULT_PAGE_LIMIT, PAGE_SIZE_OPTIONS } from '@nessie/schemas'

export const validPageSize = (value: unknown, maxPageSize = 100): number | undefined => {
  const size = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof size === 'number' && size <= maxPageSize
    && PAGE_SIZE_OPTIONS.includes(size as typeof PAGE_SIZE_OPTIONS[number]) ? size : undefined
}

export const defaultPageSize = (size = DEFAULT_PAGE_LIMIT, maxPageSize = 100): number =>
  validPageSize(size, maxPageSize) ?? [...PAGE_SIZE_OPTIONS].reverse().find((option) => option <= maxPageSize) ?? 10

/** Only a display preference is stored; cursors, rows and identity/profile data never are. */
export const readPageSize = (key: string | null, maxPageSize?: number): number | undefined => {
  if (!key || typeof window === 'undefined') return undefined
  try { return validPageSize(window.localStorage.getItem(key), maxPageSize) } catch { return undefined }
}

export const writePageSize = (key: string | null, size: number): void => {
  if (!key || typeof window === 'undefined') return
  try { window.localStorage.setItem(key, String(size)) } catch { /* Storage may be unavailable. */ }
}
