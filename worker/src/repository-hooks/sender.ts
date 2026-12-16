import { z } from 'zod'
import {
  FORGEJO_ACTION_EVENTS, forgejoTestRef, RepositoryIdentitySchema, type RepositoryInstall,
  type RepositoryReply, type RepositorySetup, type RepositorySignal,
} from '@nessie/schemas'
import { HostFailure, type HostRequest } from './host.js'

const numericId = z.number().int().safe().positive().transform(String)
const repoSchema = z.object({ id: numericId, full_name: z.string() })
const pullSchema = z.object({ number: z.number(),
  base: z.object({ ref: z.string(), repo: z.object({ id: numericId }) }),
  head: z.object({ sha: z.string() }) })
const hookSchema = z.object({ id: numericId,
  config: z.object({ url: z.string().optional(), content_type: z.string().optional() }),
  active: z.boolean(), events: z.array(z.string()).nullish().transform(value => value ?? []),
  type: z.string().optional(), name: z.string().optional() })

const accessFailure = (error: unknown, missing: number): never => {
  if (error instanceof HostFailure && [401, 403, 404].includes(error.status)) {
    throw new HostFailure(error.status === 401 ? 401 : missing)
  }
  throw error
}

const getRepository = async (request: HostRequest, setup: RepositorySetup) => {
  const repo = repoSchema.parse(await request('/repos/' + setup.repository))
  if (repo.full_name.toLowerCase() !== setup.repository.toLowerCase()) throw new HostFailure(404)
  return repo
}

export const inspect = async (request: HostRequest, setup: RepositorySetup) => {
  const root = '/repos/' + setup.repository
  const actor = z.object({ login: z.string() }).parse(await request('/user')).login
  const repo = await getRepository(request, setup)
  // Listing hooks proves read access only. A scoped GitHub token can have
  // webhook access without repository administration. The mutation is decisive.
  await request(root + '/hooks?page=1&limit=1&per_page=1').catch(error => accessFailure(error, 403))
  const pull = pullSchema.parse(await request(root + '/pulls/' + setup.pr).catch(error => accessFailure(error, 422)))
  if (pull.number !== setup.pr || pull.base.repo.id !== repo.id) throw new HostFailure(422)
  const head = RepositoryIdentitySchema.shape.head.parse(pull.head.sha)
  const checks = '/commits/' + head
  const paths: Record<RepositorySignal, string[]> = {
    comments: ['/issues/' + setup.pr + '/comments', ...(setup.provider === 'github' ? ['/pulls/' + setup.pr + '/comments'] : [])],
    reviews: ['/pulls/' + setup.pr + '/reviews'],
    checks: [checks + '/status', ...(setup.provider === 'github' ? [checks + '/check-runs'] : [])],
  }
  const readable: RepositorySignal[] = []
  await Promise.all((Object.keys(paths) as RepositorySignal[]).map(async signal => {
    try {
      await Promise.all(paths[signal].map(path => request(root + path + '?per_page=1&limit=1')))
      readable.push(signal)
    } catch (error) {
      if (error instanceof HostFailure && error.status === 401) throw error
    }
  }))
  return RepositoryIdentitySchema.parse({ actor, repositoryId: repo.id, base: pull.base.ref, head: pull.head.sha,
    readable: readable.sort() })
}

const eventsFor = (github: boolean) => github
  ? ['pull_request', 'issue_comment', 'pull_request_review', 'pull_request_review_comment', 'check_run', 'check_suite', 'status']
  : ['pull_request', 'pull_request_comment', 'pull_request_review', ...FORGEJO_ACTION_EVENTS]

type Sender = {
  repositoryId: string; actor: string; hookId?: string; callbackId?: string
  plan: RepositoryInstall; generation: string
}

const locator = z.object({ id: numericId, config: z.object({ url: z.string() }) })
const callback = (url: string, attempt?: string) => attempt ? url + '?attempt=' + attempt : url

// Read every page before deciding. Only parse the settings of a matching
// hook. A changed pinned URL, a duplicate, or an unknown marker stops setup.
const findSender = async (request: HostRequest, root: string, expected: Sender, url: string, github: boolean) => {
  const old = callback(url, expected.callbackId)
  const attempts = new Set([expected.plan.target, ...expected.plan.interrupted].map(id => callback(url, id)))
  let found: z.infer<typeof hookSchema> | undefined
  for (let page = 1; page <= 100; page++) {
    const rows = z.array(z.unknown()).parse(await request(root + '?per_page=50&limit=50&page=' + page)
      .catch(error => accessFailure(error, 403)))
    if (!rows.length) return found
    for (const row of rows) {
      const location = locator.safeParse(row)
      if (!location.success) {
        if (String((row as { id?: unknown } | null)?.id) === expected.hookId) throw new HostFailure(409)
        continue
      }
      const { id, config } = location.data
      const pinned = expected.hookId === id
      if (config.url === old && !pinned) throw new HostFailure(409)
      if (!attempts.has(config.url) && !(pinned && config.url === old)) {
        if (pinned || config.url === url || config.url.startsWith(url + '?')) throw new HostFailure(409)
        continue
      }
      const hook = hookSchema.safeParse(row)
      if (found || !hook.success || (github ? hook.data.name !== 'web'
        : !['forgejo', 'gitea'].includes(hook.data.type ?? ''))) throw new HostFailure(409)
      found = hook.data
    }
  }
  throw new HostFailure(409)
}

export const install = async (
  request: HostRequest, setup: RepositorySetup, expected: Sender, url: string, secret: string,
): Promise<RepositoryReply> => {
  const github = setup.provider === 'github'
  const root = '/repos/' + setup.repository + '/hooks'
  const events = eventsFor(github)
  const { plan } = expected
  const target = callback(url, plan.target)
  const find = () => findSender(request, root, expected, url, github)
  const repo = await getRepository(request, setup)
  const actor = z.object({ login: z.string() }).parse(await request('/user')).login
  if (repo.id !== expected.repositoryId || actor !== expected.actor) throw new HostFailure(409)
  let hook = await find()
  const valid = (item: z.infer<typeof hookSchema>) => item.active && item.config.content_type === 'json'
    && item.events.includes('pull_request') && (!github || events.every(event => item.events.includes(event)))
  if (plan.action === 'connect' && (hook ? !valid(hook) : expected.hookId && !plan.interrupted.length)) throw new HostFailure(409)
  if (hook?.config.url !== target || (plan.action === 'repair' && !valid(hook))) {
    const config = { url: target, content_type: 'json', secret, ...(github ? { insecure_ssl: '0' } : { http_method: 'post' }) }
    const data = { active: true, events: hook && plan.action === 'connect' ? hook.events : events, config }
    if (hook) {
      const current = hookSchema.parse(await request(root + '/' + hook.id).catch(error => accessFailure(error, 403)))
      if (current.id !== hook.id || current.config.url !== hook.config.url) throw new HostFailure(409)
      if (!github) {
        // v15 ignores config.secret on edit. A new rotation must also
        // replace a previous, uniquely reconciled but unacknowledged write.
        const pinned = current.id === expected.hookId && current.config.url === callback(url, expected.callbackId)
        const recovered = plan.interrupted.some(id => current.config.url === callback(url, id))
        if (plan.action === 'connect' || !(pinned || recovered)) throw new HostFailure(409)
        try { await request(root + '/' + hook.id, 'DELETE') } catch (error) {
          if (error instanceof HostFailure && [401, 403].includes(error.status)) throw error
        }
        if (await find()) throw new HostFailure(0)
        hook = undefined
      }
    }
    try {
      if (hook) await request(root + '/' + hook.id, 'PATCH', data)
      else await request(root, 'POST', { ...data, ...(github ? { name: 'web' } : { type: 'forgejo' }) })
    } catch (error) {
      if (error instanceof HostFailure && error.status >= 400 && error.status < 500) {
        if (error.status === 422) throw new HostFailure(409)
        accessFailure(error, 403)
      }
      // Unknown write outcome. Only read back, never issue a second create.
    }
    hook = await find()
  }
  if (!hook || hook.config.url !== target || !valid(hook)) throw new HostFailure(0)
  const subscribed: RepositorySignal[] = []
  if (github || hook.events.includes('pull_request_comment')) subscribed.push('comments')
  if (github || hook.events.includes('pull_request_review')
    || hook.events.includes('pull_request_review_approved')) subscribed.push('reviews')
  if (github || FORGEJO_ACTION_EVENTS.some(event => hook.events.includes(event))) subscribed.push('checks')
  const test = github ? '/pings' : '/tests?ref=' + encodeURIComponent(forgejoTestRef(expected.generation))
  await request(root + '/' + hook.id + test, 'POST').catch(error => accessFailure(error, 403))
  return { kind: 'installed', hookId: hook.id, subscribed }
}
