import { z } from 'zod'
import { readRepositoryFeedback } from './repository-feedback-read.js'
import { writerPullRequestUrl } from './repository-feedback-changes.js'
import type { Request } from './dev-ticket-pull-request.js'
import { repositoryRoot } from './dev-ticket-workspace.js'
import type { TicketWriter } from './dev-ticket-writer.js'

const sha = z.string().regex(/^[a-f0-9]{40,64}$/)
const branch = z.object({ name: z.string(), commit: z.object({ sha }) })
const comparison = z.object({ status: z.enum(['identical', 'ahead', 'behind', 'diverged']),
  base_commit: z.object({ sha }), merge_base_commit: z.object({ sha }) })

export async function mergeAncestry(writer: TicketWriter, request: Request,
  commits: Array<{ number: number; mergeCommit: string }>) {
  const repo = writer.intent.repository
  const root = repositoryRoot(repo)
  const tip = async () => {
    if (repo.provider !== 'github') return null
    const ref = branch.safeParse(await request(root + '/branches/' + encodeURIComponent(repo.base))
      .catch(() => null)).data
    return ref?.name === repo.base ? ref.commit.sha : null
  }
  const baseHead = await tip()
  const included = async (commit: string) => {
    if (!baseHead) return null
    if (baseHead === commit) return true
    const observed = comparison.safeParse(await request(root + '/compare/' + commit + '...' + baseHead + '?per_page=1')
      .catch(() => null)).data
    if (!observed || observed.base_commit.sha !== commit) return null
    return observed.merge_base_commit.sha === commit && ['ahead', 'identical'].includes(observed.status)
  }
  const merges = await Promise.all(commits.map(async pr => ({ ...pr, onBase: await included(pr.mergeCommit) })))
  if (baseHead && baseHead !== await tip()) throw new Error('The base changed while checking the merge. Read it again.')
  return { baseHead, merges }
}

/** A publisher can confirm what landed without granting access to the writer's transcript.
 * No arbitrary repository, ref, URL, GitHub body or credential travels through this tool. */
export async function mergedTicketEvidence(writer: TicketWriter, request: Request) {
  if (!writer.prNumber || writer.workUnitId) throw new Error('No linked ticket PR.')
  const snapshot = await readRepositoryFeedback(writer, request)
  if (snapshot.state !== 'merged' || !snapshot.mergeCommit) throw new Error('The host has not confirmed a merge.')
  const commits = [{ number: writer.prNumber, mergeCommit: snapshot.mergeCommit }, ...(snapshot.followUps ?? [])]
  const { baseHead, merges } = await mergeAncestry(writer, request, commits)
  return { recordedHead: writer.prHead, headChanged: snapshot.head !== writer.prHead, state: snapshot.state,
    base: writer.intent.repository.base, baseHead, merges, prHead: snapshot.head,
    checks: Object.values(snapshot.checks).map(check => check.state), incomplete: snapshot.incomplete,
    unresolvedReviews: Object.values(snapshot.discussion).filter(comment => comment.objection).length,
    notice: 'Prior reviews never verify a different head. onBase is ancestry at baseHead. Null is unverified. Check the ticket Evals and any later changes separately.' }
}

/** A retired session can verify a final revision. It cannot republish, transfer its branch or approve that revision. */
export async function verifyReleasedMerge(writer: TicketWriter, request: Request,
  expected?: { head: string; pullRequestUrl?: string }) {
  const url = writerPullRequestUrl(writer)
  if (!writer.releasedAt || !writer.withdrawnAt || writer.pendingTurn || writer.publication) {
    throw new Error('No released ticket PR to verify.')
  }
  if (!writer.prHead || !writer.prNumber) {
    throw new Error(writer.prAttemptAt
      ? 'No released ticket PR to verify.'
      : 'No released ticket PR to verify. For an open unlinked PR from an ended session, '
        + 'call dev_thread_start to launch a replacement session and reconcile the ticket branch.')
  }
  const supplied = expected?.pullRequestUrl?.toLowerCase()
  if (supplied && supplied !== url.toLowerCase()) {
    const repo = writer.intent.repository
    // GitHub retains the numeric repository ID through transfers. The caller
    // cannot choose which host, repository or pull number we read.
    const live = repo.provider === 'github' && z.object({ id: z.number().positive().int().safe(),
      full_name: z.string().min(1) }).parse(await request(repositoryRoot(repo)))
    if (!live || String(live.id) !== repo.repositoryId
      || supplied !== ('https://' + repo.host + '/' + live.full_name + '/pull/' + writer.prNumber).toLowerCase()) {
      throw new Error('No released ticket PR to verify.')
    }
  }
  const evidence = await mergedTicketEvidence(writer, request)
  if (evidence.merges[0]?.onBase !== true || expected && evidence.prHead !== expected.head) {
    throw new Error('Could not confirm the final PR head and merge on the current base.')
  }
  return { ...evidence, head: evidence.prHead, number: writer.prNumber, pullRequestUrl: url,
    readOnly: true, launched: false, published: false, reviewCarried: false, endedSessionId: writer.id }
}
