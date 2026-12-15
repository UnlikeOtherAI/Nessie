import type { ExecutorMonitorSnapshot, ExecutorSubscription } from '@nessie/schemas'

/** Full SysMon-sized fleet. These values exist only in the opt-in browser fixture. */
export const dashboardFixture = <Computer extends { id: string; label: string; status: string }>(
  computers: Computer[], monitors: Record<string, ExecutorMonitorSnapshot>, allProviders = false,
) => {
  const ids = [1, 2, 3, 4, 5].map(number => `11111111-0000-4000-8000-${String(number).padStart(12, '0')}`)
  const fleet = ids.map((id, i) => ({ ...computers[i % computers.length]!, id,
    label: ['Studio Mac', 'Maxis', 'Ondrej’s ThinkPad', 'Ubuntu', 'Build Mac'][i]!,
    status: i === 2 ? 'offline' as const : 'online' as const }))
  const now = Date.now()
  const account = (provider: ExecutorSubscription['provider'], email: string | null, remaining: number): ExecutorSubscription => ({
    provider, account: email, plan: provider === 'claude' ? 'Max' : provider === 'codex' ? 'Pro' : null,
    checkedAt: new Date(now).toISOString(), status: 'ready', workspaceKey: 'workspace-one', windows: [
      { id: 'weekly', kind: 'weekly', remainingPercent: remaining, resetsAt: new Date(now + 3 * 86400_000).toISOString() },
      { id: 'short', kind: 'session', remainingPercent: 72, resetsAt: new Date(now + 2 * 3600_000).toISOString() },
    ],
  })
  const shared = [account('claude', 'owner@example.test', 14), account('codex', 'owner@example.test', 38)]
  const accounts = [shared, shared, [], [account('kimi', 'owner@example.test', 60), account('grok', null, 40)],
    [account('claude', 'work@example.test', 85), account('codex', 'work@example.test', 92)]]
  if (allProviders) {
    const cursor = { ...account('cursor', 'owner@example.test', 35), windows: [
      { id: 'autoPercentUsed', kind: 'monthly' as const, remainingPercent: 35, resetsAt: new Date(now + 86400_000).toISOString() },
      { id: 'apiPercentUsed', kind: 'monthly' as const, remainingPercent: 70, resetsAt: new Date(now + 86400_000).toISOString() },
    ] }
    const go = { ...account('opencode', null, 80), accountKey: 'fixture-same-go-account', plan: 'Go' }
    const antigravity = { ...account('antigravity', 'owner@example.test', 50), accountKey: 'fixture-google-account' }
    const build = account('grok_build', 'owner@example.test', 40)
    accounts[0] = [...shared, cursor, build]
    accounts[1] = [...shared, cursor, go]
    accounts[3]!.push(go, antigravity)
    accounts[4]!.push(antigravity, build)
    shared[0]!.resetCredits = { availableCount: 2, nextExpiresAt: new Date(now + 86400_000).toISOString() }
  }
  const snapshots = Object.fromEntries(fleet.map((computer, i) => {
    const source = structuredClone(Object.values(monitors)[i % 2]!)
    if (i === 2) {
      source.os = 'windows'
      source.capturedAt = new Date(now - 120_000).toISOString()
      source.history = source.history.map(point => ({ ...point,
        at: new Date(Date.parse(point.at) - 120_000).toISOString() }))
    }
    const cpu = [34, 76, 12, 56, 8][i]!
    const gpu = [12, 61, null, 45, 3][i]!
    return [computer.id, { ...source, os: i === 3 ? 'linux' : source.os, cpu, gpu,
      hostname: ['studio-mac', 'maxis', 'thinkpad', 'umac', 'build-mac'][i]!, address: `192.168.1.${90 + i}`,
      cores: i === 1 ? 32 : 10, load: i === 1 ? null : 2.4,
      history: source.history.map((point, index) => ({ ...point, cpu: index === 19 ? cpu : point.cpu,
        gpu: gpu === null ? null : index === 19 ? gpu : point.gpu })),
      gpuMemoryUsedBytes: i === 1 ? 12 * 1024 ** 3 : null, gpuMemoryTotalBytes: i === 1 ? 24 * 1024 ** 3 : null,
      subscriptions: accounts[i]!, ci: { checkedAt: new Date(now).toISOString(), status: 'ready' as const,
        truncated: false, pullRequests: i < 2 ? [{ repository: 'UnlikeOtherAI/Nessie', number: 100,
          title: 'Recover a disconnected computer', url: 'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/pulls/100' }] : [] },
    } satisfies ExecutorMonitorSnapshot]
  }))
  return { computers: fleet, monitors: snapshots }
}
