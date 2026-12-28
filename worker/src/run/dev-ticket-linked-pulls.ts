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
export type FollowUp = { number: number; head: string }

// T3 can retain a URL without a snapshot after a merge or repository transfer.
// Only call the admitted publisher by numeric repository ID. An unverified link
// never supplies an endpoint, a branch, a marker or an instruction to the agent.
export async function checkTicketPulls(writer: TicketWriter, links: Links, request: Request) {
  const repo = writer.intent.repository
  if (repo.provider !== 'github' || writer.workUnitId || links.length > 12) throw unknown()
  const live = repository.parse(await request(repositoryRoot(repo)))
  if (String(live.id) !== repo.repositoryId) throw unknown()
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

export async function otherWorkOnThread(writer: TicketWriter, route: TicketWorkspace, links: Links,
  host = publisher) {
  return !!(await linkedPulls(writer, route, links, host)).followUp
}
