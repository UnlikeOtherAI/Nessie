export type QueryParamScalar = string | number | boolean | null | undefined
export type QueryParamValue = QueryParamScalar | readonly QueryParamScalar[]

/**
 * Append non-empty query parameters to a relative API or route path.
 * Omits `undefined`, `null`, `''`, and `false` (unless explicitly serialized as string).
 */
export const buildQueryString = (params?: Record<string, QueryParamValue>): string => {
  if (!params) return ''
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item === undefined || item === null || item === '' || item === false) continue
        search.append(key, item === true ? 'true' : String(item))
      }
      continue
    }
    search.set(key, value === true ? 'true' : String(value))
  }
  return search.toString()
}

export const withQueryParams = (path: string, params?: Record<string, QueryParamValue>): string => {
  const query = buildQueryString(params)
  if (!query) return path
  return `${path}${path.includes('?') ? '&' : '?'}${query}`
}
