import type { ExecutorMonitorSnapshot, ExecutorRecordResponse, ExecutorSubscription, ExecutorUsageWindow } from '@nessie/schemas'

export const DASHBOARD_LAYOUTS = ['1a', '1b', '1c'] as const
export type DashboardLayout = typeof DASHBOARD_LAYOUTS[number]
export type DashboardComputer = Pick<ExecutorRecordResponse, 'id' | 'label' | 'status'>
export type DashboardReading = {
  computer: DashboardComputer; snapshot?: ExecutorMonitorSnapshot | null
  online: boolean; stale: boolean; loading: boolean; error: boolean; subscriptionsVisible: boolean
  retry?: () => void; accessDenied?: boolean
}
export const capacityPercent = (used?: number | null, total?: number | null): number | null =>
  used == null || total == null || total <= 0 ? null : Math.min(100, 100 * used / total)
export const metricColor = (value: number | null, remaining = false): string => {
  if (value === null) return 'var(--tx3)'
  const used = remaining ? 100 - value : value
  return used >= 90 ? 'var(--danger)' : used >= 75 ? 'var(--warning)' : 'var(--success)'
}
export const headlineWindow = (subscription: ExecutorSubscription): ExecutorUsageWindow | undefined =>
  subscription.windows.find(window => window.kind === 'weekly')
    ?? subscription.windows.find(window => window.kind === 'monthly') ?? subscription.windows[0]

export type DashboardAccount = {
  key: string; subscription: ExecutorSubscription; computers: DashboardComputer[]; stale: boolean
}
/** Duplicate installations report the same allowance; they never contribute additional quota. */
export const dashboardAccounts = (readings: readonly DashboardReading[]): DashboardAccount[] => {
  const groups = new Map<string, DashboardAccount>()
  const emailsByKey = new Map<string, Set<string>>()
  for (const reading of readings.filter(value => value.subscriptionsVisible)) {
    for (const subscription of reading.snapshot?.subscriptions ?? []) {
      const email = subscription.account?.trim().toLowerCase()
      if (!email || !subscription.accountKey) continue
      const key = `${subscription.provider}:${subscription.accountKey}`
      const emails = emailsByKey.get(key) ?? new Set<string>()
      emails.add(email)
      emailsByKey.set(key, emails)
    }
  }
  const identityOf = (subscription: ExecutorSubscription): string | null => {
    const known = subscription.accountKey ? emailsByKey.get(`${subscription.provider}:${subscription.accountKey}`) : undefined
    const identity = subscription.account?.trim().toLowerCase()
      || (known?.size === 1 ? [...known][0] : subscription.accountKey)
    return identity ? `${subscription.provider}:${identity}` : null
  }
  const workspaces = new Map<string, Set<string>>()
  for (const reading of readings.filter(value => value.subscriptionsVisible)) {
    for (const subscription of reading.snapshot?.subscriptions ?? []) {
      const identity = identityOf(subscription)
      if (identity && subscription.workspaceKey) {
        const known = workspaces.get(identity) ?? new Set<string>()
        known.add(subscription.workspaceKey)
        workspaces.set(identity, known)
      }
    }
  }
  for (const reading of readings) {
    if (!reading.subscriptionsVisible) continue
    for (const [index, subscription] of (reading.snapshot?.subscriptions ?? []).entries()) {
      if (subscription.status === 'not_installed' && !subscription.account && !subscription.windows.length) continue
      if (subscription.status === 'unsupported' && !subscription.account && !subscription.windows.length) continue
      const identity = identityOf(subscription)
      const known = identity ? workspaces.get(identity) : undefined
      const workspace = subscription.workspaceKey ?? (known?.size === 1 ? [...known][0] : undefined)
      const ambiguous = !subscription.workspaceKey && (known?.size ?? 0) > 1
      const isolated = `computer:${reading.computer.id}:${subscription.provider}`
      const key = identity && !ambiguous ? `${identity}:${workspace ?? ''}` : `${isolated}:${identity ?? ''}:${index}`
      const previous = groups.get(key)
      const candidate = { key, subscription, computers: [reading.computer],
        stale: subscription.status !== 'ready' }
      if (!previous) { groups.set(key, candidate); continue }
      const newer = Date.parse(subscription.checkedAt) > Date.parse(previous.subscription.checkedAt)
      const equallyFresh = subscription.checkedAt === previous.subscription.checkedAt
        && previous.stale && !candidate.stale
      const valid = subscription.windows.length > 0
      if ((valid && !previous.subscription.windows.length) || ((newer || equallyFresh) && valid)) {
        previous.subscription = { ...subscription, account: subscription.account ?? previous.subscription.account }
        previous.stale = candidate.stale
      }
      if (!previous.subscription.account && subscription.account) {
        previous.subscription = { ...previous.subscription, account: subscription.account }
      }
      if (!previous.computers.some(computer => computer.id === reading.computer.id)) {
        previous.computers.push(reading.computer)
      }
    }
  }
  return [...groups.values()]
}

/** Windows performance counters suffix duplicate instances; the PID already distinguishes rows. */
export const processDisplayName = (name: string, os?: string): string =>
  os === 'windows' ? name.replace(/#\d+$/u, '') : name
export const processMemory = (bytes: number, locale: string): string => {
  const gib = bytes >= 1024 ** 3
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
    .format(bytes / 1024 ** (gib ? 3 : 2))
  return `${value} ${gib ? 'GiB' : 'MiB'}`
}

/** A shared timestamp scale preserves gaps and a fixed 0–100% comparison. */
export const historyPath = (history: ExecutorMonitorSnapshot['history'], key: 'cpu' | 'gpu'): string => {
  const end = Date.parse(history.at(-1)?.at ?? '')
  let previous = 0
  let connected = false
  return history.map(point => {
    const at = Date.parse(point.at)
    if (point[key] === null) { connected = false; return '' }
    const command = connected && at - previous <= 7_000 ? 'L' : 'M'
    connected = true
    previous = at
    return `${command}${Math.max(0, 300 * (at - end + 60_000) / 60_000)},${100 - point[key]!}`
  }).join(' ')
}
