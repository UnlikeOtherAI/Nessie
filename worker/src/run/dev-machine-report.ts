import { escapeDevT3Json, safeDevT3Field } from '@nessie/mcp-manage'
import { redactDetectedSecrets, type DevAgentCapacitySchema, type DevCapacityEnvironmentSchema,
  type StandaloneT3RepositoryStatusSchema, type TicketPlacementCatalogueSchema } from '@nessie/schemas'
import type { z } from 'zod'
import { MAX_TOOL_RESULT_CHARS } from './tool-util.js'

type Capacity = z.infer<typeof DevAgentCapacitySchema>
type Placement = z.infer<typeof TicketPlacementCatalogueSchema>
type Environment = z.infer<typeof DevCapacityEnvironmentSchema>
type Workspace = NonNullable<Environment['workspaces']>[number]
type Machine = (Capacity | Placement)['machines'][number]
type Report = Pick<Capacity, 'placement' | 'unassignedEnvironments' | 'machinesOmitted' | 'nextMachineOffset'
  | 'unassignedEnvironmentsOmitted'> & {
  catalogue?: Placement['catalogue']
  endedSessionId?: string
  machines: Machine[]
  standaloneRepository?: z.infer<typeof StandaloneT3RepositoryStatusSchema>
}

const encode = (value: unknown) => escapeDevT3Json(JSON.stringify(value, (_, field) =>
  typeof field === 'string' && !safeDevT3Field(field) ? '[redacted]' : field))

const environmentShell = (env: Environment): Environment => ({
  ...env, projects: [], projectsOmitted: env.projects.length + (env.projectsOmitted ?? 0) || undefined,
  workspaces: env.workspaces ? [] : undefined, workspacesOmitted: env.workspaces?.length || undefined,
})
const machineShell = (machine: Machine): Machine => ({
  ...machine, environments: machine.environments.filter(env => env.writer).map(environmentShell),
  environmentsOmitted: machine.environments.filter(env => !env.writer).length || undefined,
  ...('allowances' in machine ? {
    allowances: [], allowancesOmitted: machine.allowances.length || undefined,
    toolchain: machine.toolchain ? {} : machine.toolchain,
    toolchainOmitted: machine.toolchain ? Object.keys(machine.toolchain).length + (machine.toolchainOmitted ?? 0)
      : undefined,
  } : {}),
})

function pruneToolchain(machine: Machine): Machine {
  if (!('toolchain' in machine) || !machine.toolchain) return machine
  const entries = Object.entries(machine.toolchain)
  const safe = entries.filter(([name]) => safeDevT3Field(name))
  return safe.length === entries.length ? machine : { ...machine, toolchain: Object.fromEntries(safe),
    toolchainOmitted: (machine.toolchainOmitted ?? 0) + entries.length - safe.length }
}

export function devMachineReport(input: Report, offset = 0, focused = false) {
  const report = { ...input, machines: input.machines.map(pruneToolchain) }
  // The writer's host and handle remain visible on every page.
  const writerHosts = report.machines.filter(machine => machine.environments.some(env => env.writer))
  const otherHosts = report.machines.filter(machine => !writerHosts.includes(machine))
  const start = Math.min(offset, otherHosts.length)
  const page = start ? { ...report, machines: [...writerHosts, ...otherHosts.slice(start)], machinesOmitted: start }
    : report
  if (JSON.stringify(page).length < MAX_TOOL_RESULT_CHARS) {
    const full = encode(page)
    if (full.length < MAX_TOOL_RESULT_CHARS && redactDetectedSecrets(full) === full) return full
  }

  const guide = report.standaloneRepository
  const standaloneRepository = guide && {
    ...guide, repositories: [] as typeof guide.repositories,
    repositoriesOmitted: guide.repositoriesOmitted + guide.repositories.length,
  }
  const result: Report = { ...page, standaloneRepository, machines: writerHosts.map(machineShell),
    unassignedEnvironments: report.unassignedEnvironments.filter(env => env.writer).map(environmentShell) }
  // Appending an encoded item charges its separator too. Leave space for the omission counters and cursor.
  let remaining = MAX_TOOL_RESULT_CHARS - 512 - encode(result).length
  function reserve(item: unknown) {
    if (JSON.stringify(item).length + 1 > remaining) return false
    const cost = encode(item).length + 1
    if (cost > remaining) return false
    remaining -= cost
    return true
  }
  function append<T>(list: T[], item: T) {
    if (!reserve(item)) return false
    list.push(item)
    return true
  }
  let end = start
  for (const machine of otherHosts.slice(start)) {
    if (!append(result.machines, machineShell(machine))) break
    end++
  }
  result.machinesOmitted = report.machines.length - result.machines.length || undefined
  result.nextMachineOffset = end < otherHosts.length ? end : undefined
  const visible: Array<{ source: Environment; item: Environment }> = []
  function addEnvironments(target: Environment[], source: Environment[]) {
    let added = 0
    for (const env of source) {
      const item = env.writer ? target.find(row => row.id === env.id)! : environmentShell(env)
      if (!env.writer && !append(target, item)) continue
      added++
      visible.push({ source: env, item })
    }
    return source.length - added || undefined
  }
  result.unassignedEnvironmentsOmitted = addEnvironments(result.unassignedEnvironments, report.unassignedEnvironments)
  const sourceById = new Map(report.machines.map(machine => [machine.id, machine]))
  for (const machine of result.machines) {
    const source = sourceById.get(machine.id)!
    machine.environmentsOmitted = addEnvironments(machine.environments, source.environments)
    if ('allowances' in machine && 'allowances' in source) {
      if (machine.toolchain && source.toolchain) {
        const entries = Object.entries(source.toolchain)
        for (const [name, state] of entries) {
          if (!reserve({ [name]: state })) break
          machine.toolchain[name] = state
        }
        machine.toolchainOmitted = (source.toolchainOmitted ?? 0)
          + entries.length - Object.keys(machine.toolchain).length || undefined
      }
      for (const row of source.allowances) if (!append(machine.allowances, row)) break
      machine.allowancesOmitted = source.allowances.length - machine.allowances.length || undefined
    }
  }
  // Offer launch choices before display-only project lists.
  for (const { source, item } of visible) {
    if (!source.workspaces || !item.workspaces) continue
    for (const workspace of source.workspaces) {
      if (!append(item.workspaces, workspace) && focused) addWorkspace(item.workspaces, workspace)
    }
    item.workspacesOmitted = source.workspaces.length - item.workspaces.length || undefined
  }
  for (const { source, item } of visible) {
    for (const project of source.projects) if (!append(item.projects, project)) break
    item.projectsOmitted = (source.projectsOmitted ?? 0) + source.projects.length - item.projects.length || undefined
  }
  if (standaloneRepository && guide) {
    for (const repository of guide.repositories) {
      if (!append(standaloneRepository.repositories, repository)) break
      standaloneRepository.repositoriesOmitted--
    }
    standaloneRepository.repositoriesTruncated = standaloneRepository.repositoriesOmitted > 0
  }
  const output = encode(result)
  if (output.length >= MAX_TOOL_RESULT_CHARS || redactDetectedSecrets(output) !== output) {
    throw new Error('Cannot safely display this Computer report.')
  }
  return output

  function addWorkspace(target: Workspace[], source: Workspace) {
    const workspace = { ...source, choices: [] as Workspace['choices'],
      choicesOmitted: (source.choicesOmitted ?? 0) + source.choices.length }
    if (!append(target, workspace)) return
    for (const choice of source.choices) {
      if (append(workspace.choices, choice)) continue
      const partial = { ...choice, models: [] as typeof choice.models,
        modelsOmitted: (choice.modelsOmitted ?? 0) + choice.models.length }
      if (!append(workspace.choices, partial)) continue
      for (const model of choice.models) {
        if (append(partial.models, model)) continue
        append(partial.models, { ...model, options: [], optionsOmitted: model.options?.length })
      }
      partial.modelsOmitted -= partial.models.length
    }
    workspace.choicesOmitted -= workspace.choices.length
  }
}
