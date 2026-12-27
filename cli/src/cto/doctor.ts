import { check, pages, type Context } from './api.js'
import { computers, run } from './computers.js'

type ComputerGrant = { agentId: string; name: string; assigned: boolean; manageDevWork: boolean
  allowedOperationKeys: string[] }
type Environment = { id: string; machineId: string | null; state: string; agents: { id: string; name: string }[] }
type Capacity = { id: string; now: { sessions: { available: boolean; reason: string | null } } }
type Description = { executorId: string; apiBaseUrl: string; paused: boolean; mcpPolicy: { mode: string }
  localApps: { name: string; enabled: boolean; installed: boolean }[] }

async function localPolicy(scope: Context, id: string, execute: typeof run) {
  const info = JSON.parse(await execute('nessie-computer', ['access', 'show', '--team', id, '--json'])) as Description
  check(info.executorId === id && new URL(info.apiBaseUrl).origin === scope.api.origin,
    'Local pairing differs from the selected Computer or server.')
  const app = info.localApps.find(a => a.name === 't3-code')
  const listed = info.mcpPolicy.mode === 'listed'
  return { paused: info.paused, mode: info.mcpPolicy.mode, installed: app?.installed, enabled: app?.enabled,
    restriction: listed && !app?.enabled ? 'listed_only' : undefined,
    next: listed && !app?.enabled
      ? 'Keep listed-only access. Enabling all installed apps would also trust future apps.' : undefined }
}

// Missing access to one view is not an empty roster. Only the registered
// environment read evaluates the current T3 descriptor and agent tool policy.
export async function doctor(scope: Context, id: string, agent: string, local: boolean, execute = run) {
  const machine = (await computers(scope)).find(c => c.id === id)
  check(machine, 'Computer unavailable in this team.')
  check(!local || machine.owner, 'Only the pairing owner may check local settings.')
  const { api } = scope
  const stored = await pages<ComputerGrant>(async suffix => {
    const { data, meta } = await api.page<ComputerGrant[]>('v1/executors/' + id + '/agents?limit=100' + suffix)
    check(meta && (!meta.hasMore || meta.nextCursor))
    return { rows: data, next: meta.hasMore ? meta.nextCursor : null }
  }).catch(() => null)
  const dev = 'v1/executors/dev/'
  const envs = await api.read<{ environments: Environment[] }>(dev + 'environments').catch(() => null)
  const capacity = await api.read<{ machines: Capacity[] }>(dev + 'machines').catch(() => null)
  const use = capacity?.machines.find(m => m.id === id)?.now.sessions
  const connect = machine.owner
    ? await api.read<{ id: string }[]>(dev + 'machines/t3-connect').catch(() => null) : null
  const reported = connect?.some(m => m.id === id) ?? null
  const environments = envs?.environments.filter(e => e.machineId === id).map(e => ({
    id: e.id, state: e.state, agentGrant: e.agents.some(a => a.id === agent) ? 'granted' : 'not_visible',
    visibleTicketGrants: e.agents.map(a => ({ id: a.id, name: a.name, otherAgent: a.id !== agent })),
    possiblyTruncated: e.agents.length >= 50,
  })) ?? null
  const intelMac = machine.os === 'macos' && machine.architecture === 'x64'
  const policy = local ? await localPolicy(scope, id, execute).catch(() => null) : undefined
  return {
    machine, agent, capacity: use ? { available: use.available, reason: use.reason } : null,
    storedComputerGrants: stored?.map(g => ({ id: g.agentId, name: g.name, otherAgent: g.agentId !== agent,
      privateAssignment: g.assigned, manageDevWork: g.manageDevWork, operations: g.allowedOperationKeys })) ?? null,
    environments, environmentLimitReached: envs ? envs.environments.length >= 200 : null,
    t3ConnectReported: reported, localPolicy: policy,
    checks: [
      ...(!stored ? ['Computer grants unavailable. Ask a Computer manager to review access.'] : []),
      ...(!environments ? ['Ticket grants unavailable. Check Dev access.']
        : !environments.length ? ['No verified environment matched this Computer.'] : []),
      ...(reported === false ? ['Check T3 Connect for a managed tunnel limit or missing connection. Nessie does not report the quota.'] : []),
      ...(intelMac ? ['Check the release for a darwin-x64 service archive. A desktop download does not establish service support.'] : []),
      ...(local && !policy ? ['Local settings unavailable. Check the signed installation and existing pairing on this host.'] : []),
      'Review all other agents before relying on automatic grants. Launch still requires project, repository and runtime admission.',
    ],
    standaloneBridge: 'owner_live_request_only',
  }
}
