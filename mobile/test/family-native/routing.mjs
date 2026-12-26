// How the example server finds the answer to a request. A route module says
// `on('GET /api/v1/tasks/:task', handler)`; the handler gets who is asking and returns what the
// real route's `data` holds, or an `Answer` when the status, the `meta` or the bytes matter.

/** A no, with the status and the code the real route gives. */
export class Refusal extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

export class Answer {
  constructor(fields) {
    Object.assign(this, { status: 200, data: null }, fields)
  }
}

export const made = (data) => new Answer({ status: 201, data })
export const nothing = () => new Answer({ status: 204 })
/** A list that comes in pages: `meta` says whether there is more. */
export const paged = (data, meta = {}) => new Answer({ data, meta: { hasMore: false, nextCursor: null, prevCursor: null, ...meta } })
/** A file or a picture. */
export const bytes = (body, type) => new Answer({ body, type })

const table = []

export function on(spec, handler) {
  const [method, pattern] = spec.split(' ')
  const names = []
  const source = pattern.replace(/:([A-Za-z]+)/g, (_, name) => {
    names.push(name)
    return '([^/]+)'
  })
  table.push({ method, test: new RegExp(`^${source}$`), names, handler })
}

export function route(method, path) {
  for (const row of table) {
    const match = row.method === method && row.test.exec(path)
    if (!match) continue
    const params = Object.fromEntries(row.names.map((name, index) => [name, decodeURIComponent(match[index + 1])]))
    return { handler: row.handler, params }
  }
  return null
}

export function found(row, code = 'NOT_FOUND') {
  if (!row) throw new Refusal(404, code)
  return row
}

export const isParent = (person) => ['owner', 'admin'].includes(person.role)

/** What only a parent may ask. */
export function parentsOnly(ctx) {
  if (!isParent(ctx.asker)) throw new Refusal(403, 'FORBIDDEN')
}
