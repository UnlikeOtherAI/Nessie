import { z } from 'zod'
import { RepositoryIdentitySchema, type RepositoryReply, type RepositorySetup, type RepositorySignal } from '@nessie/schemas'
import { HostFailure, type HostRequest } from './host.js'

const numericId = z.number().int().safe().positive().transform(String)
const repoSchema = z.object({ id: numericId, full_name: z.string() })
const pullSchema = z.object({ number: z.number(),
  base: z.object({ ref: z.string(), repo: z.object({ id: numericId }) }),
  head: z.object({ sha: z.string() }) })
const hookSchema = z.object({ id: numericId,
  config: z.object({ url: z.string().optional(), content_type: z.string().optional() }),
  active: z.boolean(), events: z.array(z.string()), type: z.string().optional(), name: z.string().optional() })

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
  : ['pull_request', 'pull_request_comment', 'pull_request_review', 'workflow_run_failure', 'workflow_run_success']

export const install = async (
  request: HostRequest, setup: RepositorySetup, expected: { repositoryId: string; actor: string; hookId?: string },
  url: string, secret: string,
): Promise<RepositoryReply> => {
  const github = setup.provider === 'github'
  const root = '/repos/' + setup.repository + '/hooks'
  const events = eventsFor(github)
  let pinned = expected.hookId
  const find = async () => {
    const matches: z.infer<typeof hookSchema>[] = []
    for (let page = 1; page <= 100; page++) {
      const hooks = hookSchema.array().parse(await request(root + '?per_page=50&limit=50&page=' + page))
      if (!hooks.length) {
        const hook = matches[0]
        if (matches.length > 1 || hook && (pinned && pinned !== hook.id
          || (github ? hook.name !== 'web' : !['forgejo', 'gitea'].includes(hook.type ?? '')))) throw new HostFailure(409)
        return hook
      }
      for (const hook of hooks) {
        if (hook.id === pinned && hook.config.url !== url) throw new HostFailure(409)
        if (hook.config.url === url) matches.push(hook)
      }
    }
    throw new HostFailure(409)
  }
  const repo = await getRepository(request, setup)
  const actor = z.object({ login: z.string() }).parse(await request('/user')).login
  if (repo.id !== expected.repositoryId || actor !== expected.actor) throw new HostFailure(409)
  let hook = await find()
  const valid = (item: z.infer<typeof hookSchema>) => item.active && item.config.content_type === 'json'
    && item.events.includes('pull_request') && (!github || events.every(event => item.events.includes(event)))
  if (setup.action === 'connect' && (hook ? !valid(hook) : expected.hookId)) throw new HostFailure(409)
  if (!hook || setup.action !== 'connect') {
    const config = { url, content_type: 'json', secret, ...(github ? { insecure_ssl: '0' } : { http_method: 'post' }) }
    const data = { active: true, events, config }
    if (hook) {
      const current = hookSchema.parse(await request(root + '/' + hook.id))
      if (current.id !== hook.id || current.config.url !== url || current.id !== pinned) throw new HostFailure(409)
      if (!github) {
        // Forgejo's EditHookOption ignores config.secret. Replace only the
        // pinned sender on explicit repair or rotation, while Nessie is paused.
        try { await request(root + '/' + hook.id, 'DELETE') } catch (error) {
          if (error instanceof HostFailure && [401, 403].includes(error.status)) throw error
        }
        if (await find()) throw new HostFailure(0)
        pinned = undefined
        hook = undefined
      }
    }
    if (!hook) pinned = undefined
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
  if (!hook || !valid(hook)) throw new HostFailure(0)
  const subscribed: RepositorySignal[] = []
  if (github || hook.events.includes('pull_request_comment')) subscribed.push('comments')
  if (github || hook.events.includes('pull_request_review')
    || hook.events.includes('pull_request_review_approved')) subscribed.push('reviews')
  if (github || hook.events.some(event => event.startsWith('workflow_run_'))) subscribed.push('checks')
  await request(root + '/' + hook.id + (github ? '/pings' : '/tests'), 'POST').catch(error => accessFailure(error, 403))
  return { kind: 'installed', hookId: hook.id, subscribed }
}
