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
  config: z.object({ url: z.string().optional(), content_type: z.string().optional().catch(undefined) }),
  active: z.boolean().catch(false), events: z.array(z.string()).catch([]),
  type: z.string().optional().catch(undefined), name: z.string().optional().catch(undefined) })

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

type Hook = z.infer<typeof hookSchema>

// A familiar path alone never grants permission to remove a hook.
// An unidentified bare callback or single attempt marker stops the whole
// sweep before deletion. Sibling paths and unrelated queries are foreign.
const owns = (url: string, address: string, id: string, expected: Sender) => {
  if (address !== url && !(address.startsWith(url) && /^\?attempt=[^&#?]*$/.test(address.slice(url.length)))) {
    return false
  }
  if (id === expected.hookId && address === callback(url, expected.callbackId)) return true
  const issued = [expected.callbackId, expected.plan.target, ...(expected.plan.interrupted ?? [])]
  if (!issued.some(marker => marker && address === callback(url, marker))) throw new HostFailure(409)
  return true
}

const recheck = async (request: HostRequest, root: string, hook: Hook) => {
  const current = hookSchema.parse(await request(root + '/' + hook.id).catch(error => accessFailure(error, 403)))
  if (current.id !== hook.id || current.config.url !== hook.config.url) throw new HostFailure(409)
}

const remove = async (request: HostRequest, root: string, hook: Hook) => {
  await recheck(request, root, hook)
  try { await request(root + '/' + hook.id, 'DELETE') } catch (error) {
    if (error instanceof HostFailure && [401, 403].includes(error.status)) throw error
    // A lost delete reply is reconciled by the caller's next full read.
  }
}

const listOwned = async (request: HostRequest, root: string, expected: Sender, url: string) => {
  const hooks = new Map<string, Hook>()
  for (let page = 1; page <= 100; page++) {
    const rows = z.array(z.unknown()).parse(await request(root + '?per_page=50&limit=50&page=' + page)
      .catch(error => accessFailure(error, 403)))
    if (!rows.length) return [...hooks.values()]
    for (const row of rows) {
      const location = locator.safeParse(row)
      if (!location.success || !owns(url, location.data.config.url, location.data.id, expected)) {
        if (String((row as { id?: unknown } | null)?.id) === expected.hookId) throw new HostFailure(409)
        continue
      }
      // Ownership is an exact URL decision. Corrupt settings on an
      // owned sender must remain visible to repair.
      const hook = hookSchema.parse(row)
      hooks.set(hook.id, hook)
    }
  }
  throw new HostFailure(409)
}

// Forgejo does not enforce callback uniqueness. A POST may commit after
// timeout, even between the retry's list and create. Reconcile both before
// and after mutation and verify the surviving hook with one more full read.
const findSender = async (
  request: HostRequest, root: string, expected: Sender, url: string, readOnly = false,
) => {
  const list = () => listOwned(request, root, expected, url)
  const hooks = await list()
  const target = callback(url, expected.plan.target)
  const pinned = hooks.find(hook => hook.id === expected.hookId)
  const keep = pinned ?? hooks.find(hook => hook.config.url === target) ?? hooks[0]
  if (!keep) return undefined
  if (hooks.length > 1 && !readOnly) {
    for (const hook of hooks) if (hook.id !== keep.id) await remove(request, root, hook)
    const remaining = await list()
    if (remaining.length !== 1 || remaining[0]?.id !== keep.id
      || remaining[0].config.url !== keep.config.url) throw new HostFailure(0)
    return remaining[0]
  }
  return keep
}

export const install = async (
  request: HostRequest, setup: RepositorySetup, expected: Sender, url: string, secret?: string,
): Promise<RepositoryReply> => {
  const github = setup.provider === 'github'
  const root = '/repos/' + setup.repository + '/hooks'
  const events = eventsFor(github)
  const { plan } = expected
  const find = () => findSender(request, root, expected, url)
  const repo = await getRepository(request, setup)
  const actor = z.object({ login: z.string() }).parse(await request('/user')).login
  if (repo.id !== expected.repositoryId || actor !== expected.actor) throw new HostFailure(409)
  // A readback cannot consume the one-use key or touch the host. It
  // selects the same survivor as the installation's final guarded read.
  if (!secret) {
    const found = await findSender(request, root, expected, url, true)
    return { kind: 'observed', hook: found ? { hookId: found.id,
      callbackId: found.config.url?.split('?attempt=')[1] } : null }
  }
  if (plan.reconcileUntil && Date.now() < plan.reconcileUntil) return { kind: 'refused', reason: 'reconciling' }
  let hook = await find()
  const webHook = (item: Hook) => github ? item.name === 'web' : ['forgejo', 'gitea'].includes(item.type ?? '')
  const valid = (item: Hook) => webHook(item) && item.active && item.config.content_type === 'json'
    && item.events.includes('pull_request') && (!github || events.every(event => item.events.includes(event)))
  const pinned = hook && hook.id === expected.hookId && hook.config.url === callback(url, expected.callbackId)
  if (hook && plan.action === 'connect' && (!valid(hook) || (!github && pinned && !expected.callbackId))) {
    return { kind: 'needsRepair' }
  }
  const callbackId = plan.target
  const target = callback(url, callbackId)
  if (!github && plan.action === 'connect' && hook && (hook.config.url !== target
    || (!pinned && callbackId === expected.callbackId))) throw new HostFailure(409)
  if (hook?.config.url !== target || !valid(hook)) {
    const config = { url: target, content_type: 'json', secret, ...(github ? { insecure_ssl: '0' } : { http_method: 'post' }) }
    const data = { active: true, events: hook && plan.action === 'connect' ? hook.events : events, config }
    if (hook && (!github || !webHook(hook))) {
      // v15 ignores config.secret on edit. Only an explicit repair or
      // rotation can replace the reconciled sender.
      if (plan.action === 'connect') throw new HostFailure(409)
      await remove(request, root, hook)
      if (await find()) throw new HostFailure(0)
      hook = undefined
    } else if (hook) await recheck(request, root, hook)
    try {
      if (hook) await request(root + '/' + hook.id, 'PATCH', data)
      else await request(root, 'POST', { ...data, ...(github ? { name: 'web' } : { type: 'forgejo' }) })
    } catch (error) {
      if (error instanceof HostFailure && error.status >= 400 && error.status < 500) {
        if (error.status === 422) throw new HostFailure(409)
        accessFailure(error, 403)
      }
      // A matching hook could belong to a delayed earlier POST. A lost
      // response leaves the reservation intact until the next reconciliation.
      throw new HostFailure(0)
    }
    hook = await find()
  }
  if (!hook || hook.config.url !== target || !valid(hook)) throw new HostFailure(0)
  const subscribed: RepositorySignal[] = []
  if (github || hook.events.includes('pull_request_comment')) subscribed.push('comments')
  if (github || hook.events.includes('pull_request_review')
    || hook.events.includes('pull_request_review_approved')) subscribed.push('reviews')
  if (github || FORGEJO_ACTION_EVENTS.some(event => hook.events.includes(event))) subscribed.push('checks')
  const test = github ? '/pings' : '/tests?ref=' + encodeURIComponent(forgejoTestRef(expected.generation, hook.id))
  await request(root + '/' + hook.id + test, 'POST').catch(error => accessFailure(error, 403))
  if (!github) {
    const final = await find()
    if (!final || final.id !== hook.id || final.config.url !== target) throw new HostFailure(0)
  }
  return { kind: 'installed', callbackId, hookId: hook.id, subscribed }
}
