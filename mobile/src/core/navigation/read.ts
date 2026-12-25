/** Readers for API answers the core draws from. A field of another shape reads as absent, never as a crash. */
export type Fields = Readonly<Record<string, unknown>>

export const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {}
export const rowsOf = (value: unknown): Fields[] => Array.isArray(value) ? value.map(fieldsOf) : []
export const textOf = (value: unknown): string => typeof value === 'string' ? value : ''
export const countOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0

type Send = (
  path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal },
) => Promise<Response>

/** An answer the server refused. The body stays out of it: it may name people. */
export class ReadRefusedError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(`The server answered ${status}${code ? ` (${code})` : ''}.`)
    this.name = 'ReadRefusedError'
  }
}

const readBody = async (request: Send, path: string, init?: Parameters<Send>[1]): Promise<Fields> => {
  const response = await request(path, init)
  const body = fieldsOf(await response.json().catch(() => null))
  if (response.ok) return body
  const code = textOf(fieldsOf(body.error).code)
  throw new ReadRefusedError(response.status, code || null)
}

/** The `data` of an API answer. */
export const readData = async (request: Send, path: string, init?: Parameters<Send>[1]): Promise<unknown> =>
  (await readBody(request, path, init)).data

/** How many rows a list has, without reading them (`countOnly`). */
export const readTotal = async (request: Send, path: string): Promise<number> =>
  countOf(fieldsOf((await readBody(request, path)).meta).total)
