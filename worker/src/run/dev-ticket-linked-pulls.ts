import { z } from 'zod'
import { mergeAncestry } from './dev-ticket-merged-evidence.js'
import type { Candidate, Discovery } from './dev-ticket-import.js'
import { publisher, type Request } from './dev-ticket-pull-request.js'
import { repositoryRoot, type TicketWorkspace } from './dev-ticket-workspace.js'
import type { TicketWriter } from './dev-ticket-writer.js'
import { writerPullRequestUrl } from './repository-feedback-changes.js'
import { readRepositoryFeedback, type RepositoryFeedbackSnapshot } from './repository-feedback-read.js'

const repository = z.object({ id: z.number().positive().int().safe(), full_name: z.string().min(1) })
const unknown = () => new Error('Could not confirm every linked pull request on the ticket branch.')
type Links = NonNullable<Candidate['page']['thread']['pullRequests']>
export type FollowUp = { number: number; head: string; reopenSettledAt?: string }

export async function readGithubRepository(repo: TicketWorkspace['repository'], request: Request, signal?: AbortSignal) {
  if (repo.provider !== 'github') throw unknown()
  const live = repository.parse(await request(repositoryRoot(repo), undefined, { signal }))
  if (String(live.id) !== repo.repositoryId) throw unknown()
  return live
}

// T3 can retain a URL without a snapshot after a merge or repository transfer.
// Only call the admitted publisher by numeric repository ID. An unverified link
// never supplies an endpoint, a branch, a marker or an instruction to the agent.
async function linkedNumbers(writer: TicketWriter, links: Links, request: Request) {
  const repo = writer.intent.repository
  if (repo.provider !== 'github' || writer.workUnitId || links.length > 12) throw unknown()
  const live = await readGithubRepository(repo, request)
  const prefixes = [repo.repository, live.full_name].map(name =>
    ('https://' + repo.host + '/' + name + '/pull/').toLowerCase())
  const pending = new Set<number>()
  for (const link of links) {
    const url = link.url.toLowerCase()
    const number = Number(url.slice(url.lastIndexOf('/') + 1))
    if (!Number.isSafeInteger(number) || number <= 0 || number > 2147483647
      || !prefixes.some(prefix => url === prefix + number)) throw unknown()
    if (number === writer.prNumber && link.state !== 'open') continue
    pending.add(number)
  }
  if (pending.size > 5) throw unknown()
  return { live, pending }
}

// An open PR may exist before T3 links it. A complete empty result is
// required for cleanup; a resumption must identify the sole open PR.
export async function checkBranch(writer: TicketWriter, request: Request, name: string, expected?: FollowUp) {
  const head = name.split('/')[0] + ':' + writer.branch
  const query = new URLSearchParams({ state: 'open', head, per_page: '2' })
  const rows = z.array(z.object({ number: z.number().int().positive(), state: z.literal('open'),
    head: z.object({ ref: z.string(), sha: z.string(), repo: repository }) }))
    .parse(await request(repositoryRoot(writer.intent.repository) + '/pulls?' + query.toString()))
  if (!expected) {
    if (rows.length) throw unknown()
    return
  }
  const row = rows[0]
  if (rows.length !== 1 || !row || row.number !== expected.number || row.head.sha !== expected.head
    || row.head.ref !== writer.branch || String(row.head.repo.id) !== writer.intent.repository.repositoryId) {
    throw unknown()
  }
}

// A superseded session can reference another writer's PR. Verify closure
// without claiming publication, crediting a merge or changing any PR.
export async function verifyRetiredPulls(writer: TicketWriter, links: Links, request: Request) {
  const { live, pending } = await linkedNumbers({ ...writer, prNumber: null }, links, request)
  if (writer.prNumber) pending.add(writer.prNumber)
  if (pending.size > 5) throw unknown()
  const closed = z.object({ number: z.number().int().positive(), state: z.literal('closed'),
    base: z.object({ repo: repository }) })
  for (const number of pending) {
    const row = closed.safeParse(await request(repositoryRoot(writer.intent.repository) + '/pulls/' + number)).data
    if (row?.number !== number || row.base.repo.id !== live.id) throw unknown()
  }
  await checkBranch(writer, request, live.full_name)
}

export async function checkTicketPulls(writer: TicketWriter, links: Links, request: Request) {
  const { live, pending } = await linkedNumbers(writer, links, request)
  const closed: { number: number; mergeCommit: string; snapshot: RepositoryFeedbackSnapshot }[] = []
  let followUp: FollowUp | undefined
  for (const number of pending) {
    const pr = await readRepositoryFeedback({ ...writer, prNumber: number }, request,
      { stateOnly: true, singlePull: true })
    if (pr.state === 'open') {
      if (followUp || number <= (writer.prNumber ?? 0)) throw unknown()
      followUp = { number, head: pr.head }
    } else if (pr.state === 'merged' && pr.mergeCommit) {
      closed.push({ number, mergeCommit: pr.mergeCommit, snapshot: pr })
    } else throw unknown()
  }
  if (closed.length) {
    const evidence = await mergeAncestry(writer, request, closed)
    if (evidence.merges.some(p => p.onBase !== true)) throw unknown()
  }
  return { followUp, closed, liveName: live.full_name }
}

export async function importPulls(deps: Discovery, c: Candidate, host = publisher):
  Promise<{ followUp?: FollowUp }> {
  return linkedPulls(deps.writer, deps.route, c.page.thread.pullRequests ?? [], host)
}

async function linkedPulls(writer: TicketWriter, route: TicketWorkspace, links: Links, host = publisher):
  Promise<{ followUp?: FollowUp }> {
  // A merge receipt covers the original URL only. No cached T3 state can
  // establish whether another PR has closed, merged or reopened.
  const unresolved = links.filter(p => p.state === 'open'
    || p.url.toLowerCase() !== writerPullRequestUrl(writer).toLowerCase())
  if (!unresolved.length) return {}
  if (!writer.prNumber || links.length > 12) throw unknown()
  const { followUp } = await checkTicketPulls(writer, unresolved, await host(route))
  return { followUp }
}

export async function otherWork(deps: Discovery, c: Candidate, host = publisher) {
  return otherWorkOnThread(deps.writer, deps.route, c.page.thread.pullRequests ?? [], host)
}

// A PR linked before a move can merge after a later push. T3 may drop
// closed links. Check the recorded number against the repository, never
// replace the original publication or carry a review to the new head.
export async function findTicketMerge(writer: TicketWriter, links: Links, request: Request) {
  const linked = writer.prNumber
  const inspect = linked ? [...links, { url: writerPullRequestUrl(writer), state: null }] : links
  const { closed, followUp, liveName } = await checkTicketPulls({ ...writer, prNumber: null }, inspect, request)
  if (followUp || (!linked && closed.length !== 1)) throw unknown()
  const found = linked ? closed.find(item => item.number === linked) : closed[0]
  if (!found) throw unknown()
  await checkBranch(writer, request, liveName)
  return { ...found, liveName }
}

export async function verifiedTicketMerge(writer: TicketWriter, links: Links, request: Request, head: string) {
  const found = await findTicketMerge(writer, links, request)
  if (found.snapshot.head !== head) {
    throw new Error('Confirm the idle ticket session, its single merged PR and final head again.')
  }
  return found
}

export async function otherWorkOnThread(writer: TicketWriter, route: TicketWorkspace, links: Links,
  host = publisher) {
  return !!(await linkedPulls(writer, route, links, host)).followUp
}
