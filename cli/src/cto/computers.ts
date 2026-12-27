import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { check, Refusal, type Context } from './api.js'

type Computer = { id: string; label: string; status: string; pairedByViewer?: boolean; ownerPausedAt?: string
  lastSeenAt?: string; platformFacts?: { platform: { os: string; architecture: string }; supervisor: string }
  ownerConfirmationNeeded?: boolean }
type LocalList = { executorId: string; enabled: boolean; available: boolean; serviceOnly: boolean
  snapshot: { more: boolean; observedAt?: string; rows: { id: string; status?: string; running: boolean }[] } | null }

const summary = (c: Computer) => ({
  id: c.id, label: c.label, status: c.status, lastSeenAt: c.lastSeenAt, owner: c.pairedByViewer === true,
  ownerPaused: Boolean(c.ownerPausedAt), os: c.platformFacts?.platform.os,
  architecture: c.platformFacts?.platform.architecture, supervisor: c.platformFacts?.supervisor,
})

export async function computers({ api }: Context) {
  return (await api.read<Computer[]>('v1/executors')).map(summary)
}

export async function sessions({ api }: Context, computer?: string) {
  const lists = await api.read<LocalList[]>('v1/executors/dev/machines/t3-sessions'
    + (computer ? '?executorId=' + computer : ''))
  return lists.filter(l => !computer || l.executorId === computer).map(l => ({
    computer: l.executorId, enabled: l.enabled, available: l.available, serviceOnly: l.serviceOnly,
    observedAt: l.snapshot?.observedAt, more: l.snapshot?.more,
    threads: l.snapshot?.rows.map(({ id, status, running }) => ({ id, status, running })) ?? null,
  }))
}

type Detail = { executorId: string; threadId: string; bridgeReady: boolean
  runtimeRequests: { id: string; kind: string; status: string }[]
  items: { sourceThreadId: string; sourceItemId: string; item: { id?: string; type: string; requestId?: string
    questions?: { question: string; isSecret?: boolean }[] } }[] }

export async function questions({ api }: Context, computer: string, thread: string) {
  check(/^[A-Za-z0-9_][A-Za-z0-9_.:%-]{0,511}$/.test(thread), 'Use the exact thread ID from sessions.')
  const detail = await api.read<Detail>(`v1/executors/${computer}/t3-sessions/${encodeURIComponent(thread)}`)
  check(detail.executorId === computer && detail.threadId === thread)
  check(detail.bridgeReady === true, 'Live T3 requests unavailable. Check the pairing and open this thread in T3 Code.')
  // A completed turn can still need a reply. Only a current pending ID
  // authorizes showing a question. Never project approval or secret payloads.
  const pending = detail.runtimeRequests.filter(r => r.status === 'pending').map(r => {
    const item = detail.items.find(row => row.sourceThreadId === thread && row.item.type === 'user_input_request'
      && (row.item.requestId ?? row.item.id ?? row.sourceItemId) === r.id)
    return { id: r.id, kind: r.kind, questions: r.kind === 'user_input'
      ? item?.item.questions?.filter(q => !q.isSecret).map(q => q.question) ?? null : undefined }
  })
  return { computer, thread, pending, next: pending.length ? 'Review the pending requests in T3 Code.' : undefined }
}

export const run = async (file: string, args: string[]) => {
  try {
    return (await promisify(execFile)(file, args, { timeout: 20_000, windowsHide: true })).stdout
  } catch {
    throw new Refusal('Local service unavailable. Check the installed Nessie Computer CLI and owner account.')
  }
}

export async function reconnect(scope: Context, id: string, apply: boolean, enable: boolean,
  host = process.platform, execute = run) {
  const c = (await computers(scope)).find(m => m.id === id)
  check(c, 'Pairing unavailable in this team.')
  const read = () => scope.api.read<Computer>('v1/executors/' + id)
  const detail = await read()
  check(detail.id === id)
  const block = (next: string) => ({ ...c, action: 'none', next, blocked: true })
  if (!c.owner) return block('Ask the pairing owner to reconnect this Computer.')
  if (detail.ownerConfirmationNeeded) return block('The owner must confirm this Computer in Nessie.')
  if (detail.ownerPausedAt || c.ownerPaused) return block('The owner must review the pause on the Computer.')
  if (detail.status === 'online') return { ...c, action: 'none', status: 'online' }
  if (detail.status !== 'offline' || c.status !== 'offline') return block('Review the pairing status before reconnecting.')
  if (c.os === 'windows') return block(c.supervisor === 'service'
    ? 'Ask the owner to check the Nessie Computer service and the existing team in the Windows tray. Then run computers again.'
    : 'Sign in interactively to Windows as the pairing owner. Open Nessie Computer from Start, select the existing team in the tray and check auto-start. Keep the owner signed in and run computers again.')
  if (c.supervisor !== 'service') return block('Open the existing team in the owner’s Nessie Computer app.')
  const linux = c.os === 'linux' && host === 'linux'
  const mac = c.os === 'macos' && host === 'darwin'
  if (!linux && !mac) return block('Run reconnect on the paired host as its owner.')
  check(!enable || linux, 'Only Linux supports --enable-linger.')
  const status = await execute('nessie-computer', ['status', id])
  const line = status.split(/\r?\n/).find(value => value.startsWith('team ' + id + ': '))
  if (linux && !line?.includes('active=inactive ') && !line?.includes('active=failed ')) {
    return block('The service is busy or unavailable. Check its network and user service logs.')
  }
  if (mac && !line?.includes(': loaded ')) return block('Sign in and check the existing launch agent.')
  const action = enable ? 'enable_service_and_account_linger' : 'start_existing_service'
  if (!apply) return { ...c, action }
  const dir = join(homedir(), '.local', 'state', 'nessie-executor', id)
  const identity = JSON.parse(await execute('nessie-computer', ['team-names', '--state-dir', dir, '--json']))
  const local = identity.teams?.[0]
  check(identity.teams?.length === 1 && local?.executorId === id
    && new URL(local.apiBaseUrl).origin === scope.api.origin,
    'Existing local pairing does not match this server and Computer.')
  if (enable) await execute('nessie-computer', ['enable', id, '--yes'])
  else if (linux) await execute('systemctl', ['--user', 'start', 'nessie-executor@' + id + '.service'])
  else await execute('/bin/launchctl', ['kickstart', `gui/${process.getuid!()}/works.nessie.executor.${id}`])
  const observed = await read()
  check(observed.id === id)
  return { ...summary(observed), action, verified: observed.status === 'online',
    next: 'Check computers for an online heartbeat before requesting work.' }
}
