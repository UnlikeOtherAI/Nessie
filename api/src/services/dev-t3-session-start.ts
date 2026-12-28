import { createHash, randomUUID } from 'node:crypto'
import {
  awaitT3SessionLists, readDevMachines, t3OrganizeViewer, verifiedDevEnvironmentMachines,
} from '@nessie/executor-manage'
import {
  createMcpSecretResolver, DEV_T3_CATALOG_ID, devT3Connection, DevT3Error, DevT3Refusal, type DevT3Client,
} from '@nessie/mcp-manage'
import type { AuthorizedActionContext, DevMachine } from '@nessie/schemas'
import { t3SessionFailure, type T3SessionFailure, type T3SessionResult } from './dev-t3-session-actions.js'
import { matchComputers } from './dev-t3-session-catalogue.js'
import type { T3SessionDeps } from './dev-t3-local-session.js'

/**
 * A person's computers and starting a T3 session on one of them.
 *
 * A start goes through the T3 Code connection the person made for that computer, so T3 Code itself decides what
 * the session may do. It needs no agent: nobody but the person is asking.
 */

const SHOWN_MODELS = 40

const unavailable: Record<NonNullable<DevMachine['now']['sessions']['reason']>, string> = {
  no_access: 'This person may not use the computer.',
  pinned_elsewhere: 'The work is pinned to another computer.',
  platform_mismatch: 'The computer runs another operating system than the work needs.',
  turned_off: 'The computer is turned off in Nessie.',
  owner_paused: 'The computer is paused on the computer itself.',
  offline: 'The computer is offline.',
  work_paused: 'Work on the computer is paused.',
  not_lent: 'Only its owner can start sessions there.',
  sessions_off: 'Coding sessions are switched off for the computer.',
  builds_off: 'Builds are switched off for the computer.',
  slots_full: 'All of its session slots are in use.',
  outside_hours: 'The computer is outside its session hours.',
}
const notConnected = 'T3 Code is not connected for this computer. The person connects it once in Nessie under '
  + 'Dev, Machines: Connect T3 Code. Until then only sessions that already exist there can be used.'

/** The person's own active T3 Code connections, by the online computer each one is proven to reach. */
async function ownConnections(deps: T3SessionDeps, actor: AuthorizedActionContext) {
  const { organizationId, teamId } = actor.tenant
  const userId = actor.actor.actorId
  if (!teamId) return new Map<string, string>()
  const instances = await deps.prisma.mcpServerInstance.findMany({
    where: { organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: userId,
      installedBy: userId, lifecycleState: 'active' },
    select: { id: true }, orderBy: { id: 'asc' }, take: 50,
  })
  const verified = await verifiedDevEnvironmentMachines(deps.prisma, { organizationId, teamId },
    instances.map(instance => ({ instanceId: instance.id })))
  return new Map([...verified].flatMap(([instanceId, machineId]) => machineId ? [[machineId, instanceId] as const] : []))
}

const startBlock = (machine: DevMachine, connected: boolean): string | null => {
  if (!machine.viewer.owns) return 'It belongs to somebody else. Sessions start only on the person’s own computers.'
  const { available, reason } = machine.now.sessions
  if (!available) return reason ? unavailable[reason] : 'The computer takes no sessions now.'
  return connected ? null : notConnected
}

const t3Failure = (error: unknown): T3SessionFailure => {
  if (!(error instanceof DevT3Error)) throw error
  return error.state === 'signed_out'
    ? t3SessionFailure(409, 'T3_SIGNED_OUT',
      'T3 Code signed Nessie out on this computer. The person connects it again in Nessie under Dev, Machines.')
    : t3SessionFailure(503, 'T3_UNREACHABLE', 'T3 Code on this computer did not answer. Check that it is running there.')
}

type Connect = (deps: T3SessionDeps, actor: AuthorizedActionContext, instanceId: string) => Promise<DevT3Client>
const openConnection: Connect = async (deps, actor, instanceId) =>
  (await devT3Connection(deps.prisma, createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    actor.tenant.organizationId, instanceId, null)).client

type Providers = Awaited<ReturnType<DevT3Client['capabilities']>>['providers']
const modelIds = (provider: NonNullable<Providers[number]>) =>
  [...new Set([...provider.models].sort((a, b) => Number(b?.favorite ?? false) - Number(a?.favorite ?? false))
    .flatMap(model => model ? [model.id] : []))]

const pickComputer = <T extends { id: string; label: string }>(machines: readonly T[], wanted: string,
): T | T3SessionFailure => {
  const matches = matchComputers(machines, wanted)
  if (matches.length === 1) return matches[0]!
  return matches.length
    ? t3SessionFailure(409, 'COMPUTER_AMBIGUOUS', 'More than one computer matches. Pass an executorId: '
      + matches.map(machine => `${machine.label} ${machine.id}`).join(', ') + '.')
    : t3SessionFailure(404, 'COMPUTER_NOT_FOUND', machines.length
      ? `No computer matches. Computers: ${machines.map(machine => machine.label).join(', ')}.`
      : 'No computer is connected to the selected team.')
}
const failed = (value: object): value is T3SessionFailure => 'ok' in value && value.ok === false

export async function listT3Computers(deps: T3SessionDeps, actor: AuthorizedActionContext, computer?: string,
  connect = openConnection) {
  const { prisma, encryptionKeyRing } = deps
  if (!await t3OrganizeViewer(prisma, actor)) {
    return t3SessionFailure(403, 'DEV_UNAVAILABLE', 'Dev is not available to this person in the selected team.')
  }
  const [machines, connections, lists] = await Promise.all([
    readDevMachines(prisma, encryptionKeyRing, actor), ownConnections(deps, actor),
    awaitT3SessionLists(prisma, encryptionKeyRing, actor, undefined, 8_000),
  ])
  const listed = new Map(lists.map(list => [list.executorId, list]))
  const registered = new Map((await prisma.devEnvironment.findMany({
    where: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? undefined,
      instanceId: { in: [...connections.values()] } },
    select: { instanceId: true, remoteEnvironmentId: true },
  })).map(row => [row.instanceId, row.remoteEnvironmentId]))
  const present = (machine: DevMachine) => {
    const instanceId = connections.get(machine.id)
    const blocked = startBlock(machine, Boolean(instanceId))
    const snapshot = listed.get(machine.id)?.snapshot
    return {
      executorId: machine.id,
      name: machine.label,
      os: machine.os,
      status: machine.status,
      yours: machine.viewer.owns,
      environmentId: snapshot?.environmentId ?? (instanceId ? registered.get(instanceId) : null) ?? null,
      sessionsListed: Boolean(snapshot),
      runningSessions: machine.sessions.running,
      sessionLimit: machine.sessions.limit,
      canStart: !blocked,
      ...(blocked ? { cannotStartBecause: blocked } : {}),
    }
  }
  if (!computer) return { ok: true as const, data: { computers: machines.map(present) } }
  const machine = pickComputer(machines, computer)
  if (failed(machine)) return machine
  const instanceId = connections.get(machine.id)
  if (!instanceId || !machine.viewer.owns) return { ok: true as const, data: { computers: [present(machine)] } }
  try {
    const client = await connect(deps, actor, instanceId)
    const [projects, { providers }] = await Promise.all([client.projects(), client.capabilities()])
    return { ok: true as const, data: { computers: [present(machine)],
      projects: projects.map(project => ({ projectId: project.id, name: project.title })),
      providers: providers.flatMap(provider => {
        if (!provider) return []
        const models = modelIds(provider)
        return [{ provider: provider.providerInstanceId, kind: provider.driverKind, models: models.slice(0, SHOWN_MODELS),
          ...(models.length > SHOWN_MODELS ? { moreModels: models.length - SHOWN_MODELS } : {}) }]
      }) } }
  } catch (error) { return t3Failure(error) }
}

export type T3SessionStart = {
  computer: string
  project: string
  message: string
  title?: string
  provider?: string
  model?: string
  baseBranch?: string
  requestId?: string
}

async function chooseModel(client: DevT3Client, projectId: string, input: T3SessionStart) {
  const preferred = (await client.projectRead(projectId)).defaultModelSelection ?? undefined
  if (!input.model) return { selection: preferred && { instanceId: preferred.instanceId, model: preferred.model,
    ...(preferred.options?.length ? { options: preferred.options } : {}) } }
  const offers = (await client.capabilities()).providers.flatMap(provider =>
    provider && (!input.provider || provider.providerInstanceId === input.provider)
      && provider.models.some(model => model?.id === input.model) ? [provider.providerInstanceId] : [])
  const instanceId = offers.length === 1 ? offers[0]
    : offers.find(offer => offer === preferred?.instanceId)
  if (instanceId) return { selection: { instanceId, model: input.model } }
  return t3SessionFailure(400, 'MODEL_UNAVAILABLE', offers.length
    ? `Several providers offer ${input.model}. Pass provider as well: ${offers.join(', ')}.`
    : 'That model is not offered there. Read nessie_t3_computer_list with this computer for its models.')
}

const refusals: Record<string, string> = {
  capability_denied: 'The access this person gave the T3 Code connection does not allow starting sessions.',
  provider_unavailable: 'The model provider is not available on this computer.',
  model_unavailable: 'The model is not available on this computer.',
  runtime_mode_escalation_denied: 'The access this person gave the T3 Code connection does not allow starting sessions.',
}

/** The first line names the session until somebody renames it. */
const titleFrom = (message: string) => {
  const line = message.trim().split(/\r?\n/u)[0]!.trim()
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line
}

export async function startT3Session(deps: T3SessionDeps, actor: AuthorizedActionContext, input: T3SessionStart,
  connect = openConnection): Promise<T3SessionResult<{ executorId: string; computer: string; threadId: string
  project: string; title: string; provider: string; model: string; status: string | null; requestId: string }>> {
  if (!await t3OrganizeViewer(deps.prisma, actor)) {
    return t3SessionFailure(403, 'DEV_UNAVAILABLE', 'Dev is not available to this person in the selected team.')
  }
  if (input.provider && !input.model) return t3SessionFailure(400, 'MODEL_REQUIRED', 'Pass model together with provider.')
  const [machines, connections] = await Promise.all([
    readDevMachines(deps.prisma, deps.encryptionKeyRing, actor), ownConnections(deps, actor),
  ])
  const machine = pickComputer(machines, input.computer)
  if (failed(machine)) return machine
  const instanceId = connections.get(machine.id)
  const blocked = startBlock(machine, Boolean(instanceId))
  if (blocked || !instanceId) return t3SessionFailure(409, 'START_UNAVAILABLE', `${machine.label}: ${blocked}`)
  const requestId = input.requestId ?? randomUUID()
  let client: DevT3Client
  let project: { id: string; title: string }
  let selection: Awaited<ReturnType<typeof chooseModel>>
  try {
    client = await connect(deps, actor, instanceId)
    const projects = await client.projects()
    const wanted = input.project.trim().toLowerCase()
    const matches = projects.filter(item => item.id === input.project.trim())
    const named = matches.length ? matches : projects.filter(item => item.title.trim().toLowerCase() === wanted)
    if (named.length !== 1) {
      return t3SessionFailure(named.length ? 409 : 404, named.length ? 'PROJECT_AMBIGUOUS' : 'PROJECT_NOT_FOUND',
        named.length ? 'Several projects have that name. Pass a projectId from nessie_t3_computer_list.'
          : `No T3 Code project has that name on ${machine.label}. Projects: `
            + `${projects.slice(0, 60).map(item => item.title).join(', ') || 'none'}.`)
    }
    project = named[0]!
    selection = await chooseModel(client, project.id, input)
  } catch (error) { return t3Failure(error) }
  if (failed(selection)) return selection
  const title = input.title?.trim() || titleFrom(input.message)
  try {
    const launched = await client.launch({
      projectId: project.id,
      // T3 answers a repeated id with the session it already started. The person's id keeps ids of two people apart.
      clientRequestId: 'nessie-' + createHash('sha256')
        .update(JSON.stringify([actor.actor.actorId, requestId])).digest('hex').slice(0, 40),
      title,
      message: input.message,
      ...(selection.selection ? { modelSelection: selection.selection } : {}),
      ...(input.baseBranch ? { workspaceStrategy: { type: 'worktree' as const, startFromOrigin: true,
        baseRef: input.baseBranch.startsWith('origin/') ? input.baseBranch : `origin/${input.baseBranch}` } } : {}),
    })
    return { ok: true, data: { executorId: machine.id, computer: machine.label, threadId: launched.threadId,
      project: project.title, title, provider: launched.modelSelection.instanceId,
      model: launched.modelSelection.model, status: launched.status, requestId } }
  } catch (error) {
    if (error instanceof DevT3Refusal) {
      return t3SessionFailure(409, 'T3_REFUSED', refusals[error.code]
        ?? 'T3 Code refused the start. Check the project, the model and the base branch.')
    }
    if (error instanceof DevT3Error && error.state === 'signed_out') return t3Failure(error)
    if (!(error instanceof DevT3Error)) throw error
    return t3SessionFailure(504, 'START_UNCONFIRMED', 'T3 Code did not confirm the start, so the session may exist. '
      + `Look for it with nessie_t3_session_list, or repeat this call with requestId ${requestId}: that cannot start `
      + 'a second one.')
  }
}
