import { nessieHttp, nessieOrigin } from '../nessie-http.js'

export class Refusal extends Error {}

export function check(value: unknown, message = 'Unexpected Nessie response. Check the server version.'): asserts value {
  if (!value) throw new Refusal(message)
}

export function uuid(value: unknown): string {
  check(typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value),
    'Use the exact UUID from the inspected result.')
  return value
}

type Page<T> = { data: T; meta?: { hasMore: boolean; nextCursor: string | null } }

// Only a locally configured API origin can receive the operator's credential.
// Never resolve a server-provided URL, follow a redirect or echo an error body.
export class Api {
  readonly origin: string
  #token: string
  constructor() {
    try { this.origin = nessieOrigin(process.env.NESSIE_CTO_API) }
    catch { throw new Refusal('Use Nessie Cloud or a literal HTTP loopback origin for NESSIE_CTO_API.') }
    this.#token = process.env.NESSIE_CTO_SESSION?.trim() ?? ''
    delete process.env.NESSIE_CTO_SESSION
    check(this.#token, 'Supply a current Nessie person session via NESSIE_CTO_SESSION.')
  }

  redact(text: string) { return text.replaceAll(this.#token, '[redacted]') }

  async page<T>(path: string, body?: object): Promise<Page<T>> {
    const url = new URL('/api/' + path, this.origin)
    const response = await nessieHttp(url, 30_000, this.#token, body)
    const status = response.status
    if (!response.ok) {
      await response.body?.cancel()
      const hint = status === 401 ? 'Renew the person session.'
        : status === 409 ? 'State changed. Inspect again before acting.'
        : 'Check the selected team, permissions and current state.'
      throw new Refusal(`Nessie refused the request (HTTP ${status}). ${hint}`)
    }
    check(response.body)
    const decoder = new TextDecoder()
    let data = ''
    for await (const chunk of response.body) {
      data += decoder.decode(chunk, { stream: true })
      check(data.length <= 32_000_000, 'Nessie response exceeded the size limit.')
    }
    const result = JSON.parse(data + decoder.decode()) as Page<T>
    check(result?.data != null)
    return result
  }

  async read<T>(path: string, body?: object) {
    return (await this.page<T>(path, body)).data
  }
}

export type Context = { api: Api; user: string; team: string; organization: string; project: string }
type Project = { id: string; name: string; teamId?: string; archivedAt?: string; abbreviation?: string;
  organizationId: string; viewerCanWrite?: boolean }

export async function context(api: Api, team?: string, project?: string) {
  const me = await api.read<{ user: { id: string }; context: { organizationId: string; teamId: string } }>('auth/me')
  const selected = uuid(me.context.teamId)
  check(!team || selected === team, 'The session has a different selected team. Sign in to the requested team.')
  const scope = { api, user: uuid(me.user.id), team: selected, organization: uuid(me.context.organizationId),
    project: project ?? '' }
  if (team && !project) return { scope, projects: [] }
  const projects = (await api.read<Project[]>('v1/tasks/projects'))
    .filter(p => p.organizationId === scope.organization && (!p.teamId || p.teamId === selected) && !p.archivedAt)
    .map(({ id, name, abbreviation, viewerCanWrite }) => ({ id, name, abbreviation, viewerCanWrite }))
  check(!project || projects.some(p => p.id === project), 'Project unavailable in this team.')
  return { scope, projects }
}

export async function pages<T>(load: (suffix: string) => Promise<{ rows: T[]; next: string | null }>) {
  const seen = new Set<string>()
  const all: T[] = []
  let suffix = ''
  for (;;) {
    const { rows, next } = await load(suffix)
    all.push(...rows)
    if (next === null) return all
    check(typeof next === 'string' && next && !seen.has(next), 'Invalid pagination. No complete result.')
    seen.add(next)
    suffix = '&cursor=' + encodeURIComponent(next)
  }
}
