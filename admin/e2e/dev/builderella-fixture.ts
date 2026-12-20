import type { BuilderellaDispatch } from '@nessie/schemas'
import sample from './builderella-sample.json'

// MIT Builderella dashboard sample values, with sign-in material omitted.
// This emulates two Computers, not the production list or the frame transport.
const encode = (bytes: Uint8Array) => {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}
const decode = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
const algorithm = { name: 'ECDH', namedCurve: 'P-256' }
async function make(label: string, i: number) {
  const pair = await crypto.subtle.generateKey(algorithm, true, ['deriveKey'])
  const publicKey = encode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  return { pair, host: { executorId: '33333333-0000-4000-8000-00000000000' + i, publicKey,
    fleetId: 'flt_' + String(i).repeat(32), label } }
}
let controllers: Promise<Awaited<ReturnType<typeof make>>[]> | undefined

// The second controller predates adaptive scheduling. Keep the two responses
// independent so changing tabs also exercises the dashboard's query lifetime.
function fleet(fleetId: string, adaptive: boolean) {
  const machines = sample.fleet.machines.map((machine, index) => {
    if (!adaptive) return machine
    if (index === 0) return { ...machine, adaptive: {
      cpu_scale_bps: 8075, avg_cpu_used_milli: 24_640, avg_cpu_percent: 77,
      clean_runs: 1, distress_events: 2, last_distress_at: sample.fleet.server_time - 360_000,
      last_distress_reason: 'memory pressure while running work',
    } }
    if (index === 1) return { ...machine, adaptive: {
      cpu_scale_bps: 10_000, avg_cpu_used_milli: 2880, avg_cpu_percent: 12,
      clean_runs: 0, distress_events: 0,
    } }
    return machine
  })
  return { ...sample.fleet, fleet_id: fleetId, machines }
}

const compatibility = {
  machines: sample.fleet.machines.map(({ id, name, connected, managed_ceiling, inventory }) => ({
    id, name, connected, managed_ceiling, platform: inventory.os.platform, os_version: inventory.os.os_version,
  })),
  jobs: sample.jobs.slice(0, 1).map(job => ({
    job_id: job.id, project: job.project_name, recipe: job.recipe, phase: job.phase,
    placement: { type: 'machine', machine: 'builder-1' }, peak: job.envelope.peak,
    cells: sample.fleet.machines.map(machine => ({
      machine_id: machine.id, eligible_now: machine.name === 'builder-1',
      blocker: machine.name === 'builder-1' ? undefined : {
        machine: machine.name, code: 'placement_constraint', message: 'Pinned to builder-1', permanent: true,
      },
    })),
  })),
}

export async function builderellaFixture(params: URLSearchParams, init?: RequestInit) {
  if (params.get('fleets') === 'none') return Response.json({ data: [] })
  if (params.get('fleets') === 'arriving') {
    params.delete('fleets')
    return Response.json({ data: [] })
  }
  const sources = await (controllers ??= Promise.all([make('London', 1), make('Prague', 2)]))
  if (!init?.body) return Response.json({ data: sources.map(item => item.host) })
  const request: BuilderellaDispatch = JSON.parse(String(init.body))
  const { executorId, fleetId, publicKey, id, expiresAt, clientKey, payload } = request
  const source = sources.find(item => item.host.executorId === executorId && item.host.fleetId === fleetId
    && item.host.publicKey === publicKey)
  if (!source) return new Response(null, { status: 404 })
  const client = await crypto.subtle.importKey('raw', decode(clientKey), algorithm, false, [])
  const key = await crypto.subtle.deriveKey({ name: 'ECDH', public: client }, source.pair.privateKey,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const context = [id, expiresAt, fleetId, publicKey].join('|')
  const encoder = new TextEncoder()
  const bytes = decode(payload)
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12),
    additionalData: encoder.encode('request|' + context) }, key, bytes.slice(12))
  const { token, path } = JSON.parse(new TextDecoder().decode(clear))
  const resource = path.split('?')[0].slice(1)
  const status = token === 'demo' ? 200 : 401
  const data = resource === 'whoami' ? { ...sample.whoami, fleet_id: fleetId, name: source.host.label }
    : resource === 'fleet' ? fleet(fleetId, source === sources[0])
      : resource === 'fleet/compatibility' ? compatibility
        : resource.startsWith('jobs/') ? sample.jobs.find(job => job.id === resource.slice(5))
          : sample[resource as keyof typeof sample]
  if (resource === 'events') await new Promise(resolve => setTimeout(resolve, 1800))
  const text = status !== 200 || resource === 'events' ? '' : JSON.stringify(data ?? [])
  const input = new Blob([JSON.stringify({ status, text })]).stream().pipeThrough(new CompressionStream('gzip'))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('response|' + context) },
    key, await new Response(input).arrayBuffer())
  return Response.json({ data: { id, payload: encode(new Uint8Array([...iv, ...new Uint8Array(cipher)])) } })
}
