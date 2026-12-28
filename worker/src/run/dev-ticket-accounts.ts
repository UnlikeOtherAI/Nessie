import { createHash } from 'node:crypto'
import { readDevAgentCapacity, verifiedDevEnvironmentMachine, type DevAllowanceObservation } from '@nessie/executor-manage'
import type { T3PlacementAllowance } from '@nessie/schemas'
import type { EquivalentAccount, TicketWorkspace } from './dev-ticket-workspace.js'
import { actorContextInTeam } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

export type AccountReadings = {
  remoteEnvironmentId: string | null
  allowances: readonly T3PlacementAllowance[]
  readings: DevAllowanceObservation[]
}

export async function ticketAccountObserver(ctx: BuiltinToolRuntimeContext,
  env: { instanceId: string; machineId: string | null; remoteEnvironmentId: string | null }) {
  const { installedBy } = await ctx.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: env.instanceId },
    select: { installedBy: true } })
  const usage: AccountReadings = { remoteEnvironmentId: env.remoteEnvironmentId, allowances: [], readings: [] }
  return {
    usage,
    observer: {
      machineId: env.machineId, ownerId: installedBy,
      observe: (row: DevAllowanceObservation) => { usage.readings.push(row) },
      observeT3: (rows: readonly T3PlacementAllowance[]) => { usage.allowances = rows },
    },
  }
}

// The same binding and pairing owner checks apply when configuring a running
// writer as when choosing a new one. Never read from an adjacent registration.
export async function writerAccountReadings(ctx: BuiltinToolRuntimeContext, route: TicketWorkspace) {
  const { prisma, executorCommandEncryptionSecret: ring } = ctx
  const env = await prisma.devEnvironment.findFirst({ where: { id: route.environmentId, teamId: route.teamId,
    machineId: route.machineId, organizationId: route.organizationId } })
  if (!ring || !env?.instanceId || !env.machineId
    || !await verifiedDevEnvironmentMachine(prisma, route, env.instanceId, env.machineId)) {
    throw new Error('Verify the current Computer before changing the ticket account.')
  }
  const { usage, observer } = await ticketAccountObserver(ctx, { ...env, instanceId: env.instanceId })
  const rows = await readDevAgentCapacity(prisma, ring, actorContextInTeam(ctx.actorContext, route.teamId),
    ctx.agentId, new Date(), [env.machineId], null, [observer], false, [env.machineId])
  if (!rows.some(row => row.id === env.machineId)) throw new Error('The Computer is no longer available.')
  return usage
}

export function placementReading(usage: AccountReadings, driver: string, instance: string, now: number) {
  if (!usage.remoteEnvironmentId) return
  const key = createHash('sha256').update(JSON.stringify([driver, usage.remoteEnvironmentId + ':' + instance])).digest('hex')
  const matches = usage.allowances.filter(row => row.providerKey === key)
  if (matches.length !== 1) return
  const row = matches[0]!
  const age = now - Date.parse(row.checkedAt)
  if (age >= 0 && age < 300_000 && now < Date.parse(row.expiresAt)) return row
}

type OfferedAccount = { driver: string; choiceId: string
  allowance?: 'unknown' | 'exhausted' | 'remaining'; allowanceRank?: number }

// Advisory ranks refer only to comparable choices on this page. Placement
// checks all eligible choices again, including those omitted by pagination.
export function describeAllowances(choices: OfferedAccount[], ids: Map<string, string>, usage: AccountReadings) {
  const now = Date.now()
  const entries = choices.filter(c => ['codex', 'claudeAgent'].includes(c.driver))
    .map(c => ({ c, row: placementReading(usage, c.driver, ids.get(c.choiceId) ?? '', now) }))
  for (const { c, row } of entries) {
    c.allowance = !row ? 'unknown' : row.remainingPercent === 0 ? 'exhausted' : 'remaining'
    if (row?.comparableGroup == null || !row.remainingPercent) continue
    const peers = entries.filter(p => p.c.driver === c.driver && p.row?.remainingPercent !== 0)
    if (peers.length > 1 && peers.every(p => p.row?.comparableGroup === row.comparableGroup)) {
      c.allowanceRank = 1 + peers.filter(p => p.row!.remainingPercent > row.remainingPercent).length
    }
  }
}

// Never sum quotas across windows, machines or identities. Unknown plans
// cannot be ranked. A tie preserves the explicitly requested account.
export function accountDecision(accounts: EquivalentAccount[], usage: AccountReadings,
  excluded: (account: EquivalentAccount) => boolean, now = Date.now()) {
  const selected = accounts[0]
  if (!selected) throw new Error('Missing selected account.')
  const options = accounts.map(account => ({ account, reading: placementReading(usage,
    account.driver, account.instance, now) })).filter(o => !excluded(o.account) && o.reading?.remainingPercent !== 0)
  if (!options.length) return { kind: 'exhausted' } as const
  if (options.length > 1) {
    if (options.some(o => !o.reading)) return { kind: 'refresh' } as const
    if (options[0]!.reading!.comparableGroup === null
      || options.some(o => o.reading!.comparableGroup !== options[0]!.reading!.comparableGroup)) {
      return { kind: 'incomparable' } as const
    }
    options.sort((a, b) => b.reading!.remainingPercent - a.reading!.remainingPercent)
  }
  const first = options[0]!
  return first.account === selected ? { kind: 'accept' } as const
    : { kind: 'prefer', choice: first.account.choice } as const
}

export function requireAccount(decision: ReturnType<typeof accountDecision>) {
  switch (decision.kind) {
    case 'prefer':
      throw new Error(JSON.stringify({ reason: 'prefer_available_account', modelSelection: decision.choice }))
    case 'refresh':
      throw new Error('Missing current T3 limits for equivalent accounts. Refresh dev_machines and retry after a heartbeat.')
    case 'incomparable':
      throw new Error('T3 accounts have different or unknown allowance windows. Use a compatible provider or wait for guidance.')
    case 'exhausted':
      throw new Error('No allowance remains for this selection. Choose an approved alternative or wait for reset.')
    case 'accept': return
  }
}
