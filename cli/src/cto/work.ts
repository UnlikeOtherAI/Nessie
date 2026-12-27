import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { check, uuid, type Context } from './api.js'
import { ticket, writers } from './project.js'

type Challenge = { nonce: string; proof: string; expires: number }
type Preview = { title: string; purpose: string; detail: string; agent: string; rule: string
  evals: { title: string; description: string; checkedAt: string | null }[] }
type Goal = { owner: { kind: string; id: string }; state: string; revision: number; canResume: boolean
  objective: string }

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Only the signed, short-lived challenge is cached. Its hash binds the exact
// request even after a lost HTTP response. Never mint a new one on retry.
export async function start(scope: Context, id: string, trigger: string, confirm?: string) {
  const path = `v1/tasks/${id}/work/start/${trigger}`
  const root = join(homedir(), '.nessie', 'cto-previews')
  const key = (challenge: Challenge) => digest([
    scope.api.origin, scope.user, scope.team, scope.project, id, trigger, challenge,
  ])
  const current = await ticket(scope, id)
  if (confirm) {
    check(/^[0-9a-f]{64}$/.test(confirm), 'Supply the review ID from start --dry-run.')
    const saved = await readFile(join(root, confirm), 'utf8').catch(() => '')
    check(saved, 'Review missing on this host. Verify any prior pickup before preparing another start.')
    const challenge = JSON.parse(saved) as Challenge
    check(key(challenge) === confirm, 'Review belongs to a different request.')
    const result = await scope.api.read<{ eventId: string }>(path, challenge)
    return { eventId: uuid(result.eventId), ticket: id, trigger, state: 'accepted', next: 'Verify with receipt --event.' }
  }
  check(current.canEdit && current.triggers.some(t => t.id === trigger),
    'Run now is unavailable. Inspect the assignment, rule, board permissions and existing work.')
  check(!current.reasons.includes('dependency'), 'A visible dependency is unfinished.')
  const { preview, confirmation } = await scope.api.read<{ preview: Preview; confirmation: Challenge }>(path + '/confirmation', {})
  check(confirmation?.proof && confirmation.nonce && Number.isSafeInteger(confirmation.expires))
  const review = key(confirmation)
  await mkdir(root, { recursive: true, mode: 0o700 })
  await writeFile(join(root, review), JSON.stringify(confirmation), { flag: 'wx', mode: 0o600 })
  return { review, expires: new Date(confirmation.expires).toISOString(), ticket: id, trigger,
    title: preview.title, purpose: preview.purpose, detail: preview.detail, agent: preview.agent, rule: preview.rule,
    evals: preview.evals.map(({ title, description, checkedAt }) => ({ title, description, checkedAt })) }
}

export async function resume(scope: Context, id: string, work: string, revision?: number) {
  const row = await ticket(scope, id)
  const target = row.records.find(r => r.id === work)
  check(row.canEdit && target?.goalEnabled && target.endedAt === null,
    'Select a live ticket Goal you may control. Resolve other holds at their source.')
  const path = 'v1/tasks/goals/ticket_work/' + work
  const read = async (body?: object) => {
    const goal = await scope.api.read<Goal>(path, body)
    check(goal.owner.kind === 'ticket_work' && goal.owner.id === work && Number.isSafeInteger(goal.revision))
    return { work, state: goal.state, revision: goal.revision, canResume: goal.canResume, objective: goal.objective }
  }
  const goal = await read()
  if (revision === undefined) return goal
  check(goal.revision === revision && goal.canResume === true, 'Goal changed or cannot resume. Review it again.')
  const accepted = await read({ revision, action: 'resume' })
  return { ticket: id, ...accepted, next: 'Read the Goal and writer status again to verify progress.' }
}

export async function receipt(scope: Context, id: string, event: string) {
  const row = await ticket(scope, id)
  const record = row.records.find(r => r.startedByEventId === event)
  if (!record) return { event, verified: false, state: 'unverified', lastSkip: row.lastSkip,
    next: 'Check ticket history and permissions. Do not issue another start.' }
  const visible = await writers(scope).catch(() => null)
  const sessions = visible?.filter(w => w.taskId === id)
    .flatMap(w => w.sessions.filter(s => s.workId === record.id)) ?? null
  return { event, verified: true, state: 'picked_up', record, sessions,
    writerActive: sessions?.length ? sessions.some(s => s.active && s.state === 'working') : null }
}
